// "Fund this paycheck": when a paycheck lands, suggests how much of it to
// put in each envelope so the money is there when each bill comes around,
// then offers a few ideas for whatever is left. Nothing moves until a
// button is tapped. The arithmetic is fundingPlan in money.js.

import { h, money, rerender, goTo } from '../ui.js';
import { today, addDays, fundingPlan, expectedIncome, debtStatus, goalStatus, priceChanges } from '../money.js';
import { budgetPeriod, budgetMode, activeBills } from './shared.js';
import { debtStrategy } from './debts.js';
import * as db from '../db.js';

// Which payday was last funded or skipped, shared by the family so the
// card doesn't come back on someone else's phone.
const FUND_SETTINGS = '00000000-0000-4000-8000-000000000010';
const round2 = (n) => Math.round(n * 100) / 100;
const day = (date) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// Adds to what an envelope is assigned in the current week or month.
function addTo(envelopeId, amount) {
  const { start, end } = budgetPeriod(today());
  const existing = db.all('assign').find((a) => a.week >= start && a.week <= end && a.envelopeId === envelopeId);
  db.put('assign', { ...existing, week: start, envelopeId, amount: round2((Number(existing?.amount) || 0) + amount) });
}

// Why a line asks for what it does, in a few words.
function reason(line, now) {
  if (line.kind === 'spending') return `This paycheck's share of ${money(line.total)} a month`;
  if (line.kind === 'goal') return `Goal of ${money(line.total)} by ${day(line.date)}` + (line.paydays > 1 ? ` · ${line.paydays} paydays to go` : '');
  const what = line.payments === 1 ? (line.billName === line.name ? '' : `${line.billName}: `) + money(line.total) : `${money(line.total)} in bills`;
  const held = line.held > 0.004 ? ` · ${money(line.held)} already set aside` : line.overspent > 0.004 ? ` · plus ${money(line.overspent)} the envelope is overspent` : '';
  if (line.date < now) return `${what}, was due ${day(line.date)}${held}`;
  return `${what} due ${line.payments === 1 ? '' : 'by '}${day(line.date)}` + (line.paydays > 1 ? ` · ${line.paydays} paydays to go` : '') + held;
}

// Ideas for money that's left once bills and basics are covered. Each is
// worked out from the family's own numbers; `add` is an envelope and an
// amount when one tap can act on it.
function ideas(left, budget, envelopes, txs, now) {
  const out = [];
  const spare = Math.floor(left / 10) * 10;

  // Extra toward debt: the one the payoff plan is aimed at.
  const owing = db.all('debt').map((d) => ({ ...d, ...debtStatus(d, txs) })).filter((d) => d.balance > 0);
  const target = [...owing].sort((a, b) => (debtStrategy() === 'avalanche' ? (Number(b.apr) || 0) - (Number(a.apr) || 0) : a.balance - b.balance))[0];
  if (target && spare >= 20) {
    const amount = Math.min(spare, 200, Math.ceil(target.balance));
    const saved = (amount * (Number(target.apr) || 0)) / 1200;
    out.push({
      text: `Put an extra ${money(amount)} on ${target.name}.`,
      note: saved >= 0.01 ? `At ${target.apr}%, that's about ${money(saved)} less interest every month from here on.` : 'Every extra dollar brings the debt-free date closer.',
      add: target.envelopeId && db.get(target.envelopeId) ? { envelopeId: target.envelopeId, amount } : null,
    });
  }

  // A savings goal that isn't reached yet, the nearest date first.
  const goal = envelopes
    .map((e) => ({ e, status: goalStatus({ amount: e.goalAmount, date: e.goalDate }, budget.rows.get(e.id)?.available, now) }))
    .filter((g) => g.status && !g.status.reached)
    .sort((a, b) => (a.e.goalDate || '9') < (b.e.goalDate || '9') ? -1 : 1)[0];
  if (goal && left >= 1) {
    const amount = Math.floor(Math.min(left, goal.status.remaining, 200));
    if (amount >= 1) out.push({ text: `Add ${money(amount)} to ${goal.e.name}.`, note: `${money(goal.status.remaining)} to go to reach ${money(goal.status.target)}.`, add: { envelopeId: goal.e.id, amount } });
  }

  // Regular payments that just went up: worth a look before they're funded for ever.
  for (const c of priceChanges(txs, now).filter((c) => c.change > 0).slice(0, 2)) {
    out.push({ text: `${c.name} went up from ${money(c.was)} to ${money(c.now)}.`, note: `That's ${money(c.change * 12)} more a year if it's monthly. Still worth it?`, go: 'bills' });
  }

  // An envelope sitting on far more than it uses.
  const idle = envelopes
    .map((e) => ({ e, available: budget.rows.get(e.id)?.available || 0 }))
    .filter(({ e, available }) => Number(e.plan) > 0 && !(Number(e.goalAmount) > 0) && available > 2 * e.plan && available >= 100 && e.group !== 'Debt')
    .sort((a, b) => b.available - a.available)[0];
  if (idle) out.push({ text: `${idle.e.name} is holding ${money(idle.available)}.`, note: "That's more than two months of its target. If it isn't on purpose, some could go elsewhere." });

  return out;
}

// `budget` is budgetFor's answer for the week or month containing today.
export function renderFund(budget) {
  const now = today();
  const paychecks = db.all('paycheck');
  const txs = db.all('tx');
  const envelopes = db.all('envelope').filter((e) => !e.archived);
  // What each envelope already has: its balance, plus anything assigned
  // to it for a later week or month.
  const { end } = budgetPeriod(now);
  const have = new Map(envelopes.map((e) => [e.id, budget.rows.get(e.id)?.available || 0]));
  for (const a of db.all('assign')) if (a.week > end && have.has(a.envelopeId)) have.set(a.envelopeId, have.get(a.envelopeId) + (Number(a.amount) || 0));
  // The money to hand out: what's unassigned, plus a paycheck that's due
  // by today but hasn't shown up from the bank yet.
  const pending = expectedIncome(paychecks, txs, addDays(now, -3), now, now).reduce((sum, p) => sum + p.amount, 0);
  const pool = round2(budget.leftToAssign + pending);
  const plan = fundingPlan({ envelopes, bills: activeBills(), paychecks, have, pool, now, assignments: db.all('assign'), periodStart: (date) => budgetPeriod(date).start });
  if (!plan) return null;

  const settings = db.get(FUND_SETTINGS) || { id: FUND_SETTINGS };
  const save = (changes) => { db.put('settings', { ...settings, ...changes }); rerender(); };
  const done = settings.funded === plan.payday.date;
  // When there's no plan to show, say why in one line, so the card never
  // just vanishes, and offer the way back.
  const status = (text, again) =>
    h('p', { class: 'muted small fund-status' }, `Paycheck plan, ${day(plan.payday.date)}: ${text}` + (plan.next ? ` Next payday ${day(plan.next.date)}.` : ''), again && h('button', { class: 'link', onclick: () => save({ funded: '', ideasHidden: '' }) }, 'Show the plan'));
  if (pool <= 0.004) return status('everything is assigned, so there\'s nothing left to plan.');
  if (done && settings.ideasHidden === plan.payday.date) return status(`hidden, with ${money(pool)} still unassigned.`, true);
  const asking = !done && plan.total > 0;

  const left = asking ? plan.left : pool;
  const list = left > 0.004 ? ideas(left, budget, envelopes, txs, now) : [];
  const ideaRows = list.map((idea) =>
    h(
      'div',
      { class: 'tx-line fund-line' },
      h('span', {}, idea.text, h('div', { class: 'muted small' }, idea.note)),
      idea.add
        ? h('button', { onclick: () => { addTo(idea.add.envelopeId, idea.add.amount); rerender(); } }, 'Add')
        : idea.go && h('button', { class: 'link', onclick: () => goTo(idea.go) }, 'Review')
    )
  );

  if (!asking) {
    if (list.length === 0) return status(done ? `assigned. ${money(pool)} is still unassigned.` : `every envelope has what it needs for now. ${money(pool)} is still unassigned.`, done);
    return h(
      'div',
      { class: 'card fund' },
      h('div', { class: 'list-head' }, h('h2', {}, `Ideas for the ${money(left)} left`), h('button', { class: 'link', onclick: () => save({ funded: plan.payday.date, ideasHidden: plan.payday.date }) }, 'Hide')),
      ideaRows
    );
  }

  const row = (line) =>
    h(
      'div',
      { class: 'tx-line fund-line' },
      h('span', {}, line.name, line.urgent > 0 && h('span', { class: 'badge' }, line.dueSoon ? 'Due before next payday' : 'Overspent'), h('div', { class: 'muted small' }, reason(line, now), line.short > 0.004 && h('span', { class: 'neg' }, ` · ${money(line.short)} short`))),
      h('strong', {}, money(line.amount))
    );
  const funded = plan.lines.filter((l) => l.amount > 0);
  const unfunded = plan.lines.filter((l) => !(l.amount > 0));

  return h(
    'div',
    { class: 'card fund' },
    h('div', { class: 'list-head' }, h('h2', {}, 'Fund this paycheck'), h('strong', {}, money(pool))),
    h(
      'p',
      { class: 'muted small' },
      `${plan.payday.names.join(' + ')}, ${day(plan.payday.date)}.` +
        (pending > 0 ? ' Counting pay that\'s due but hasn\'t arrived from the bank yet.' : '') +
        (plan.next ? ` Next payday ${day(plan.next.date)}.` : '') +
        ` ${money(pool)} hasn't been given a job yet` + (budget.assignedLater > 0.004 ? `, after the ${money(budget.assignedLater)} already assigned to later ${budgetMode()}s` : '') + '. Here\'s where it would do the most good.'
    ),
    funded.map(row),
    // When the money runs out, the envelopes it didn't reach are folded
    // away so the card stays about what this paycheck CAN do.
    unfunded.length > 0 &&
      h(
        'details',
        { class: 'fund-rest' },
        h('summary', {}, `${unfunded.length} more envelope${unfunded.length === 1 ? '' : 's'} this paycheck doesn't reach`, h('span', { class: 'muted small' }, ` ${money(unfunded.reduce((sum, l) => sum + l.short, 0))}`)),
        unfunded.map(row)
      ),
    h(
      'div',
      { class: 'pay-totals' },
      h('div', { class: 'tx-line' }, h('span', { class: 'muted' }, 'Bills and basics'), h('span', {}, money(plan.total))),
      plan.short > 0.004
        ? h('div', { class: 'tx-line' }, h('strong', {}, 'Short of the plan by'), h('strong', { class: 'neg' }, money(plan.short)))
        : h('div', { class: 'tx-line' }, h('strong', {}, 'Left to decide'), h('strong', { class: 'pos' }, money(plan.left)))
    ),
    plan.short > 0.004 && h('p', { class: 'small' }, 'That\'s normal while the envelopes are catching up: the plan asks each paycheck to start saving for bills further out, as well as paying the ones due now. What\'s due soonest is covered first, and the gap shrinks as later paydays chip in.'),
    h(
      'div',
      { class: 'button-row' },
      h(
        'button',
        {
          class: 'primary',
          onclick: () => {
            for (const line of plan.lines) if (line.amount > 0) addTo(line.envelopeId, line.amount);
            save({ funded: plan.payday.date });
          },
        },
        'Assign all'
      ),
      h('button', { class: 'link', onclick: () => save({ funded: plan.payday.date, ideasHidden: plan.payday.date }) }, 'Skip this paycheck')
    ),
    h('p', { class: 'muted small' }, 'Adds these to what each envelope already has. Change any of them in the envelope\'s box below afterwards.'),
    ideaRows.length > 0 && h('div', { class: 'expected' }, h('div', { class: 'muted small' }, `Ideas for the ${money(left)} left`), ideaRows)
  );
}
