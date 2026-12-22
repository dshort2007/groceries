// The weekly envelope budget.

import { h, money, num, numberField, rerender, goTo } from '../ui.js';
import { today, addDays, weekStart, budgetFor, monthlyTargets, goalStatus, expectedIncome, neededLater, mergeEnvelope } from '../money.js';
import { budgetMode, setBudgetMode, budgetPeriod, activeBills } from './shared.js';
import { renderFund } from './fund.js';
import * as db from '../db.js';

let cursor = today(); // any date inside the week or month on screen
let editing = false;
let showQuiet = false; // envelopes with nothing going on are tucked away
const revealed = new Set(); // groups whose tucked-away envelopes are showing
let incomeOpen = false;
let covering = null; // id of the overspent envelope being covered

// Which groups are expanded, remembered on this device. '*' means all.
const OPEN_KEY = 'budget-open';
function openGroups() {
  try {
    return new Set(JSON.parse(localStorage.getItem(OPEN_KEY)) || []);
  } catch {
    return new Set();
  }
}
function saveOpenGroups(open) {
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify([...open]));
  } catch {
    // Not remembered, that's all.
  }
}

// Nothing planned, nothing in it, nothing happening: not worth a row.
const isQuiet = (row, target, e) =>
  !(Number(e?.goalAmount) > 0) && target.amount === 0 && Math.abs(row.available) < 0.005 && row.assigned === 0 && row.assignedMonth === 0 && row.spent === 0;

const STARTER = [
  ['Giving', ['Tithe']],
  ['Housing', ['Rent', 'Utilities']],
  ['Food', ['Groceries', 'Dining Out']],
  ['Transportation', ['Gas', 'Car Maintenance']],
  ['Personal', ['Pocket Money', 'Clothing']],
  ['Debt', ['Debt Payments']],
];

const shortDate = (date) =>
  new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// Envelopes grouped the way they were set up, groups in first-seen order.
function grouped(envelopes) {
  const groups = new Map();
  for (const e of [...envelopes].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))) {
    const name = e.group || 'Other';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(e);
  }
  return groups;
}

// Set how much goes into an envelope for the week on screen.
function setAssigned(envelopeId, amount) {
  // One record per envelope per period, dated the period's first day. Any
  // others inside the period (left from budgeting weekly, say) are folded in.
  const { start, end } = budgetPeriod(cursor);
  const existing = db.all('assign').filter((a) => a.week >= start && a.week <= end && a.envelopeId === envelopeId);
  const [first, ...extras] = existing;
  for (const extra of extras) db.remove(extra.id);
  db.put('assign', { ...first, week: start, envelopeId, amount: amount ?? 0 });
  rerender();
}

// Cover an overspent envelope: assign it enough to get back to $0.00.
// The money comes from Left to assign ('left') or out of another envelope.
function cover(envelopeId, from, rows) {
  const row = rows.get(envelopeId);
  let amount = -row.available;
  if (from !== 'left') {
    const source = rows.get(from);
    amount = Math.min(amount, Math.max(0, source.available));
    setAssigned(from, Math.round((source.assigned - amount) * 100) / 100);
  }
  covering = null;
  setAssigned(envelopeId, Math.round((row.assigned + amount) * 100) / 100);
}

// Brings in a setup file: accounts, envelopes, debts and bills. Items can
// point at each other by "key" (a debt's envelopeKey, a bill's accountKey);
// those are swapped for the real ids as everything is created.
async function loadSetupFile(file) {
  try {
    const setup = JSON.parse(await file.text());
    const ids = new Map();
    let sort = Date.now();
    const create = (kind, { key, envelopeKey, accountKey, ...record }) => {
      if (envelopeKey) record.envelopeId = ids.get(envelopeKey) || '';
      if (accountKey) record.accountId = ids.get(accountKey) || '';
      const id = db.put(kind, { ...record, sort: sort++ });
      if (key) ids.set(key, id);
    };
    for (const a of setup.accounts || []) create('account', { type: 'checking', startBalance: 0, startDate: today(), ...a });
    for (const e of setup.envelopes || []) create('envelope', e);
    for (const d of setup.debts || []) create('debt', { ...d, asOf: today(), asOfAt: Date.now() });
    for (const b of setup.bills || []) create('bill', b);
    rerender();
  } catch {
    alert("That file couldn't be read as a setup file.");
  }
}

function renderEmpty() {
  return h(
    'div',
    { class: 'card' },
    h('h2', {}, 'Set up your envelopes'),
    h('p', { class: 'muted' }, 'An envelope is a pot of money for one purpose: rent, groceries, gas. Start from a setup file made from your spreadsheet, or from a short common list you can edit.'),
    h(
      'div',
      { class: 'button-row' },
      h(
        'label',
        { class: 'button primary' },
        'Load my setup file',
        h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: (e) => e.target.files[0] && loadSetupFile(e.target.files[0]) })
      ),
      h(
        'button',
        {
          onclick: () => {
            let sort = Date.now();
            for (const [group, names] of STARTER) {
              for (const name of names) db.put('envelope', { name, group, plan: 0, sort: sort++ });
            }
            rerender();
          },
        },
        'Start with a common list'
      )
    )
  );
}

function renderEnvelope(e, row, target, rows) {
  if (editing) {
    const update = (field, value) => { db.put('envelope', { ...e, [field]: value }); rerender(); };
    return h(
      'div',
      { class: 'envelope editing' },
      h('label', { class: 'field grow' }, h('span', {}, 'Name'), h('input', { type: 'text', value: e.name, data: { key: `name-${e.id}` }, onchange: (ev) => update('name', ev.target.value.trim() || e.name) })),
      h('label', { class: 'field grow' }, h('span', {}, 'Group'), h('input', { type: 'text', value: e.group || '', list: 'groups', data: { key: `group-${e.id}` }, onchange: (ev) => update('group', ev.target.value.trim()) })),
      // An envelope that pays bills takes its target from them.
      target.bills.length > 0
        ? h('label', { class: 'field' }, h('span', {}, 'Monthly target'), h('input', { type: 'text', value: money(target.amount), disabled: true, title: 'Set by the bills paid from this envelope. Change the bill to change this.' }))
        : numberField('Monthly target', e.plan || '', (v) => update('plan', v ?? 0), { key: `plan-${e.id}` }),
      // Optional savings goal: an amount to build up to, and by when.
      numberField('Goal amount', e.goalAmount || '', (v) => update('goalAmount', v ?? 0), { key: `goal-${e.id}`, placeholder: 'None' }),
      h('label', { class: 'field' }, h('span', {}, 'Goal date'), h('input', { type: 'date', value: e.goalDate || '', data: { key: `goald-${e.id}` }, onchange: (ev) => update('goalDate', ev.target.value) })),
      // Fold this envelope into another: its transactions, budget amounts,
      // bills and remembered payees all move across.
      h(
        'label',
        { class: 'field' },
        h('span', {}, 'Merge into'),
        h(
          'select',
          {
            onchange: (ev) => {
              const to = db.get(ev.target.value);
              ev.target.value = '';
              if (!to || !confirm(`Move everything in "${e.name}" into "${to.name}"?\n\nIts transactions, budget amounts, bills and remembered payees all move across, and "${e.name}" is removed. This can't be undone, except by restoring a backup.`)) return;
              const data = Object.fromEntries(['envelope', 'tx', 'assign', 'bill', 'debt', 'person', 'rule'].map((kind) => [kind, db.all(kind)]));
              for (const [kind, record] of mergeEnvelope(data, e.id, to.id)) db.put(kind, record);
              rerender();
            },
          },
          h('option', { value: '' }, 'Choose…'),
          db.all('envelope').filter((o) => !o.archived && o.id !== e.id).sort((x, y) => x.name.localeCompare(y.name)).map((o) => h('option', { value: o.id }, o.name))
        )
      ),
      h(
        'button',
        {
          class: 'danger',
          onclick: () => {
            if (Math.abs(row.available) >= 0.005) {
              return alert(`${e.name} still has ${money(row.available)} in it. Change what's assigned so it's at $0.00, then remove it.`);
            }
            db.put('envelope', { ...e, archived: true });
            rerender();
          },
        },
        'Remove'
      )
    );
  }

  // One compact line: name, the box to assign into, and what's available.
  // Spending and progress sit underneath in small print, only when there's
  // something to say.
  const notes = [
    row.spent !== 0 && `Spent ${money(row.spent)}`,
    target.amount > 0 && (budgetMode() === 'month' ? `Target ${money(target.amount)}` : `${money(row.assignedMonth)} of ${money(target.amount)}/mo`),
  ].filter(Boolean);
  const goal = goalStatus({ amount: e.goalAmount, date: e.goalDate }, row.available, today());
  if (goal) {
    notes.push(
      goal.reached
        ? `Goal of ${money(goal.target)} reached`
        : `Goal ${money(goal.target)}` + (goal.late ? ', past its date' : goal.perWeek ? `: ${budgetMode() === 'month' ? `${money(goal.perMonth)} a month` : `${money(goal.perWeek)} a week`} gets there by ${shortDate(e.goalDate)}` : `: ${money(goal.remaining)} to go`)
    );
  }
  return h(
    'div',
    { class: 'envelope' },
    h(
      'div',
      { class: 'envelope-name' },
      h('div', {}, e.name),
      notes.length > 0 && h('div', { class: 'muted small' }, notes.join(' · ')),
      goal && h('span', { class: 'meter', role: 'img', 'aria-label': `${Math.round(goal.share * 100)}% of the goal` }, h('span', { style: `width:${goal.share * 100}%` })),
      row.available < -0.004 &&
        (covering === e.id
          ? h(
              'div',
              { class: 'cover' },
              h(
                'select',
                { 'aria-label': `Cover ${e.name} from`, onchange: (ev) => ev.target.value && cover(e.id, ev.target.value, rows) },
                h('option', { value: '' }, `Cover ${money(-row.available)} from…`),
                h('option', { value: 'left' }, 'Left to assign'),
                db
                  .all('envelope')
                  .filter((o) => o.id !== e.id && rows.get(o.id)?.available > 0.004)
                  .sort((x, y) => x.name.localeCompare(y.name))
                  .map((o) => h('option', { value: o.id }, `${o.name} (${money(rows.get(o.id).available)})`))
              ),
              h('button', { class: 'link', onclick: () => ((covering = null), rerender()) }, 'Cancel')
            )
          : h('button', { class: 'link small', onclick: () => ((covering = e.id), rerender()) }, `Overspent by ${money(-row.available)}. Cover it`))
    ),
    h('input', {
      type: 'number',
      step: 'any',
      inputMode: 'decimal',
      placeholder: '0.00',
      'aria-label': `Assign to ${e.name}`,
      value: row.assigned || '',
      data: { key: `assign-${e.id}` },
      onchange: (ev) => setAssigned(e.id, num(ev.target.value)),
    }),
    h('span', { class: 'pill ' + (row.available < -0.004 ? 'neg' : row.available > 0.004 ? 'pos' : 'muted'), title: 'Available' }, money(row.available))
  );
}

export function renderBudget() {
  const allEnvelopes = db.all('envelope');
  const envelopes = allEnvelopes.filter((e) => !e.archived);
  if (envelopes.length === 0) return [renderEmpty()];

const monthly = budgetMode() === 'month';
  const { start: week, end: periodEnd } = budgetPeriod(cursor);
  const isNow = week === budgetPeriod(today()).start;
  const label = monthly
    ? new Date(week + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : `${shortDate(week)} – ${shortDate(periodEnd)}`;
    const budget = budgetFor(
    { envelopes: allEnvelopes, transactions: db.all('tx'), assignments: db.all('assign'), accounts: db.all('account') },
    week,
    periodEnd
  );
  const left = budget.leftToAssign;
  const targets = monthlyTargets(envelopes, activeBills());

  const nav = h(
    'div',
    { class: 'week-nav' },
    h('button', { 'aria-label': monthly ? 'Previous month' : 'Previous week', onclick: () => { cursor = addDays(week, -1); rerender(); } }, '‹'),
    h(
      'div',
      {},
      // Tap the dates to jump to the week or month containing any day.
      h('label', { class: 'jump', title: 'Jump to a date' }, h('strong', {}, label), h('input', { type: 'date', value: cursor, 'aria-label': 'Jump to a date', onchange: (ev) => { if (ev.target.value) { cursor = ev.target.value; rerender(); } } })),
      !isNow && h('button', { class: 'link', onclick: () => { cursor = today(); rerender(); } }, monthly ? 'This month' : 'This week')
    ),
    h('button', { 'aria-label': monthly ? 'Next month' : 'Next week', onclick: () => { cursor = addDays(periodEnd, 1); rerender(); } }, '›')
  );

  const incomeAmount = h('input', { type: 'number', step: 'any', min: '0', inputMode: 'decimal', placeholder: 'Amount', required: true });
  const incomeFrom = h('input', { type: 'text', placeholder: 'From, e.g. Paycheck', required: true });
  // Pay that's due before this period ends but hasn't arrived. It's shown
  // beside what you have, never mixed into it: you can plan with it, but
  // it isn't spendable until it lands.
  const paydays = db.all('paycheck');
  const expected = expectedIncome(paydays, db.all('tx'), week, periodEnd, today());
  const coming = expected.reduce((sum, e) => sum + e.amount, 0);
  // Looking at a week or month that hasn't started: pay due between now
  // and its first day will have arrived by then, so it counts as carried in.
  const nowStart = budgetPeriod(today()).start;
  const earlier = week > nowStart ? expectedIncome(paydays, db.all('tx'), nowStart, addDays(week, -1), today()).reduce((sum, e) => sum + e.amount, 0) : 0;
  // Money assigned to later weeks or months is waiting on later pay, so it
  // is set aside when asking whether THIS period's plan is covered.
  const later = budget.assignedLater;
  const word = monthly ? 'month' : 'week';
  // The headline is what's left for THIS period: money already assigned to
  // later ones is waiting on later pay, so it isn't held against this one.
  const here = Math.round((left + later) * 100) / 100;
  const afterPay = Math.round((here + coming + earlier) * 100) / 100;
  // How much of what's left here do the later plans lean on, after the pay
  // expected in those later periods?
  const laterAssigned = db.all('assign').filter((a) => a.week > periodEnd);
  const lastPlanned = laterAssigned.reduce((max, a) => (a.week > max ? a.week : max), periodEnd);
  const laterPay = later > 0 ? expectedIncome(paydays, db.all('tx'), addDays(periodEnd, 1), budgetPeriod(lastPlanned).end, today()) : [];
  const needed = neededLater(afterPay, laterAssigned, laterPay, (date) => budgetPeriod(date).end);
  const free = Math.round((afterPay - needed) * 100) / 100;
  const carried = budget.carriedIn;
  // With pay still expected this period, the headline counts it: that's the
  // number you're planning against. What's in hand today sits underneath.
  const planning = coming + earlier > 0;
  const head = planning ? afterPay : here;
  const waiting = planning && here < -0.004 ? ` ${money(Math.min(-here, coming + earlier))} of what's assigned is waiting on pay that hasn't arrived, so it isn't there to spend yet.` : '';
  const tone = head > 0.004 ? (needed > 0.004 && free <= 0.004 ? 'done' : 'todo') : head >= -0.004 ? 'done' : 'over';
  const summary = h(
    'div',
    { class: 'card left ' + tone },
    h('div', { class: 'muted small' }, planning ? `Left to plan this ${word}, counting expected pay` : `Left to assign this ${word}`),
    h('div', { class: 'big' }, money(head)),
    h(
      'p',
      { class: 'small' },
      tone === 'over'
        ? planning
          ? `Even with the pay expected this ${word}, you've assigned more than you'll have by then. Take some back out, or move it to a later ${word}.`
          : "You've assigned more than you have. Take some back out of an envelope."
        : needed > 0.004 && head > 0.004
          ? (free > 0.004
              ? `${money(needed)} of this is needed for plans in later ${word}s. ${money(free)} is free to assign.`
              : `All of this is needed for plans in later ${word}s, so leave it unassigned and it carries over.`) + waiting
          : (tone === 'todo' ? 'Give every dollar a job: keep assigning until this reaches $0.00.' : 'Every dollar has a job.') + waiting
    ),
    (Math.abs(carried) > 0.004 || earlier > 0) &&
      h(
        'div',
        { class: 'expected muted small' },
        h('div', { class: 'tx-line' }, h('span', {}, earlier > 0 ? `Carried over, counting pay due before ${shortDate(week)}` : carried > 0 ? `Carried over from earlier ${word}s` : `Short coming in from earlier ${word}s`), h('span', {}, money(Math.round((carried + earlier) * 100) / 100))),
        budget.incomeThisWeek > 0.004 && h('div', { class: 'tx-line' }, h('span', {}, `Income so far this ${word}`), h('span', {}, money(budget.incomeThisWeek))),
        h('div', { class: 'tx-line' }, h('span', {}, `Assigned this ${word}`), h('span', {}, money(Math.round((here - carried - budget.incomeThisWeek) * 100) / 100)))
      ),
    coming > 0 &&
      h(
        'div',
        { class: 'expected' },
        h('div', { class: 'tx-line' }, h('span', {}, `Expected by ${shortDate(periodEnd)}`), h('strong', {}, money(coming))),
        expected.map((e) => h('div', { class: 'tx-line muted small' }, h('span', {}, `${e.name}, ${shortDate(e.date)}`), h('span', {}, money(e.amount)))),
      ),
    planning && h('div', { class: 'expected' }, h('div', { class: 'tx-line' }, h('span', {}, 'In hand today, before that pay'), h('strong', { class: here < -0.004 ? 'neg' : null }, money(here)))),
    later > 0 &&
      h(
        'div',
        { class: 'expected muted small' },
        h('div', { class: 'tx-line' }, h('span', {}, `Already assigned to later ${word}s`), h('span', {}, money(later))),
        h('div', { class: 'tx-line' }, h('span', {}, 'Left overall, counting those'), h('span', {}, money(left)))
      ),
    left < -0.004 && paydays.length === 0 && h('p', { class: 'muted small' }, 'Planning before payday? Add your paydays under Bills, By paycheck, and expected pay will show here.'),
    incomeOpen
      ? h(
          'form',
          {
            class: 'income-form',
            onsubmit: (ev) => {
              ev.preventDefault();
              const amount = num(incomeAmount.value);
              if (!(amount > 0)) return;
              const now = today();
              db.put('tx', {
                date: now >= week && now <= periodEnd ? now : week,
                payee: incomeFrom.value.trim(),
                amount,
                envelopeId: 'income',
                created: Date.now(),
              });
              incomeOpen = false;
              rerender();
            },
          },
          incomeAmount,
          incomeFrom,
          h('button', { type: 'submit' }, 'Add income')
        )
      : h('button', { class: 'link', onclick: () => { incomeOpen = true; rerender(); } }, '+ Add income'),
    budget.incomeThisWeek > 0 && h('p', { class: 'muted small' }, `Income this ${monthly ? 'month' : 'week'}: ${money(budget.incomeThisWeek)}`)
  );

  const todo =
    budget.needsEnvelope > 0 &&
    h(
      'button',
      { class: 'card notice', onclick: () => goTo('tx') },
      `${budget.needsEnvelope} transaction${budget.needsEnvelope === 1 ? ' needs' : 's need'} an envelope ›`
    );

  const open = openGroups();
  let quietCount = 0;
  const groups = [...grouped(envelopes)].map(([name, all]) => {
    const quiet = all.filter((e) => isQuiet(budget.rows.get(e.id), targets.get(e.id), e));
    quietCount += quiet.length;
    // While editing, show everything so anything can be renamed or removed.
    // Every group always shows, so nothing goes missing. Its unused
    // envelopes stay folded away inside it until asked for.
    const showAll = editing || showQuiet || revealed.has(name);
    const list = showAll ? all : all.filter((e) => !quiet.includes(e));
    const hidden = all.length - list.length;

    const available = all.reduce((sum, e) => sum + budget.rows.get(e.id).available, 0);
    const assigned = all.reduce((sum, e) => sum + budget.rows.get(e.id).assigned, 0);
    const overspent = all.some((e) => budget.rows.get(e.id).available < -0.004);
    return h(
      'details',
      {
        class: 'card group',
        open: editing || open.has('*') || open.has(name) || undefined,
        ontoggle: (ev) => {
          // Remember the choice. "All open" becomes a plain list first so
          // closing one group doesn't close the rest.
          const now = openGroups();
          if (now.has('*')) {
            now.delete('*');
            for (const g of grouped(envelopes).keys()) now.add(g);
          }
          if (ev.target.open) now.add(name);
          else now.delete(name);
          saveOpenGroups(now);
        },
      },
      h(
        'summary',
        {},
        h('span', { class: 'group-name' }, name, h('span', { class: 'muted small' }, list.length > 0 ? ` (${list.length})` : ` (${hidden} unused)`)),
        h(
          'span',
          { class: 'group-totals' },
          assigned !== 0 && h('span', { class: 'muted small' }, `${money(assigned)} assigned`),
          h('span', { class: 'pill ' + (overspent ? 'neg' : available > 0.004 ? 'pos' : 'muted') }, money(available))
        )
      ),
      list.map((e) => renderEnvelope(e, budget.rows.get(e.id), targets.get(e.id), budget.rows)),
      hidden > 0 && h('button', { class: 'link more-envelopes', onclick: () => { revealed.add(name); rerender(); } }, `+ ${hidden} unused envelope${hidden === 1 ? '' : 's'}`)
    );
  });
  const groupNames = [...grouped(envelopes).keys()];
  const allOpen = open.has('*') || groupNames.every((g) => open.has(g));

  const name = h('input', { type: 'text', placeholder: 'New envelope', required: true });
  const group = h('input', { type: 'text', placeholder: 'Group', list: 'groups' });
  const addForm = h(
    'form',
    {
      class: 'card add-envelope',
      onsubmit: (ev) => {
        ev.preventDefault();
        if (!name.value.trim()) return;
        db.put('envelope', { name: name.value.trim(), group: group.value.trim(), plan: 0, sort: Date.now() });
        rerender();
      },
    },
    name,
    group,
    h('button', { type: 'submit', class: 'primary' }, 'Add')
  );

  return [
    nav,
    summary,
    // The paycheck plan belongs to today, so it only shows on the current week or month.
    isNow && !editing && renderFund(budget),
    todo,
    !editing &&
      h(
        'div',
        { class: 'budget-tools' },
        h('button', { class: 'link', onclick: () => { saveOpenGroups(allOpen ? [] : ['*']); rerender(); } }, allOpen ? 'Collapse all' : 'Expand all'),
        // Budget by the week or by the month. This is the family's shared
        // choice, not just this device's.
        h(
          'span',
          { class: 'mode-pick' },
          ['week', 'month'].map((m) =>
            h('button', { class: 'chip plain' + (budgetMode() === m ? ' on' : ''), 'aria-pressed': String(budgetMode() === m), onclick: () => { setBudgetMode(m); cursor = today(); rerender(); } }, m === 'week' ? 'Weekly' : 'Monthly')
          )
        ),
        quietCount > 0 &&
          h('button', { class: 'link', onclick: () => { showQuiet = !showQuiet; rerender(); } }, showQuiet ? 'Hide unused envelopes' : `Show ${quietCount} unused`)
      ),
    ...groups,
    editing && h('p', { class: 'muted small' }, 'Monthly target is optional: roughly what you mean to put in that envelope each month. A goal is for saving up: set an amount (and a date if there is one) and the envelope shows how far along it is and what to set aside each week or month. If bills are paid from an envelope, its target is worked out from them (a $72 bill every 3 months counts as $24 a month) and is changed on the Bills tab. It moves no money. It only lets the app show how far along you are ("$200 of $440 this month") and where the gaps are on the Overview.'),
    h('datalist', { id: 'groups' }, [...grouped(envelopes).keys()].map((g) => h('option', { value: g }))),
    h(
      'div',
      { class: 'button-row' },
      h('button', { onclick: () => { editing = !editing; rerender(); } }, editing ? 'Done editing' : 'Edit envelopes')
    ),
    editing && addForm,
  ];
}
