// The budgeting math: weeks, envelopes, debt payoff and reading bank files.
// No screen code here, so it can all be tested (see tests/money.test.js).

const round2 = (n) => Math.round(n * 100) / 100;

// ---------- Dates (always plain "YYYY-MM-DD" text) ----------

export function today() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(date, days) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// The first day of the budget week a date falls in. Weeks start on Friday
// (day 5), matching the paydays in the family spreadsheet.
export function weekStart(date, startDay = 5) {
  const day = new Date(date + 'T00:00:00Z').getUTCDay();
  return addDays(date, -((day - startDay + 7) % 7));
}

// The same day-of-month some months later. A bill due on the 31st lands on
// the last day of shorter months.
export function addMonths(date, months, day = Number(date.slice(8))) {
  const total = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const pad = (n) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(Math.min(day, last))}`;
}

// The budget period a date falls in: a week starting Friday, or a calendar
// month. Returns its first and last day.
export function periodOf(date, mode) {
  if (mode === 'month') {
    const start = date.slice(0, 7) + '-01';
    return { start, end: addDays(addMonths(start, 1), -1) };
  }
  const start = weekStart(date);
  return { start, end: addDays(start, 6) };
}

// ---------- Transactions ----------

// A purchase can be split across envelopes ($80 at Walmart: $60 groceries,
// $20 clothing). This returns the pieces of a transaction, so the rest of
// the math never has to care whether it was split.
export function parts(t) {
  if (Array.isArray(t.splits) && t.splits.length > 0) {
    return t.splits.map((p) => ({ date: t.date, envelopeId: p.envelopeId, amount: Number(p.amount) || 0 }));
  }
  return [{ date: t.date, envelopeId: t.envelopeId, amount: Number(t.amount) || 0 }];
}

// What each account holds: its starting balance plus everything since.
// Credit cards are negative when money is owed.
export function accountBalances(accounts, transactions) {
  const balances = new Map(accounts.map((a) => [a.id, Number(a.startBalance) || 0]));
  for (const t of transactions) {
    if (balances.has(t.accountId)) {
      balances.set(t.accountId, balances.get(t.accountId) + (Number(t.amount) || 0));
    }
  }
  for (const [id, value] of balances) balances.set(id, round2(value));
  return balances;
}

// ---------- Envelope budget ----------
//
// How money flows:
//   - A transaction marked "income" adds to the pool waiting to be assigned.
//   - An assignment moves money from that pool into an envelope, for a week.
//   - A transaction filed under an envelope takes money out of it (or puts
//     it back, for a refund).
//   - Money already sitting in a bank account when you start counts as
//     income too: it's yours to assign. Credit cards don't, they're debt.
// An envelope's balance carries forward forever; the week is just the lens.

// `week` is the first day of the period being looked at and `end` its last
// day: a week by default, or a whole month when budgeting monthly.
export function budgetFor({ envelopes, transactions, assignments, accounts = [] }, week, end = addDays(week, 6)) {
  const month = week.slice(0, 7);
  const rows = new Map(
    envelopes.map((e) => [e.id, { assigned: 0, assignedMonth: 0, spent: 0, available: 0 }])
  );

  let income = 0;
  let incomeThisWeek = 0;
  let assignedTotal = 0;
  let assignedLater = 0; // assigned to weeks or months after this one
  let carriedIn = 0; // unassigned money brought in from before this period
  let needsEnvelope = 0;

  for (const a of assignments) {
    const amount = Number(a.amount) || 0;
    // Money assigned to a later week or month is spoken for too, so it
    // comes off what's left to assign. It only reaches the envelope's
    // balance once that period arrives.
    assignedTotal += amount;
    if (a.week < week) carriedIn -= amount;
    if (a.week > end) {
      assignedLater += amount;
      continue;
    }
    const row = rows.get(a.envelopeId);
    if (!row) continue;
    row.available += amount;
    if (a.week >= week) row.assigned += amount;
    if (a.week.slice(0, 7) === month) row.assignedMonth += amount;
  }

  for (const a of accounts) {
    if (a.type !== 'credit' && (a.startDate || '') <= end) income += Number(a.startBalance) || 0;
    if (a.type !== 'credit' && (a.startDate || '') < week) carriedIn += Number(a.startBalance) || 0;
  }

  for (const t of transactions) {
    const pieces = parts(t);
    if (pieces.some((p) => !p.envelopeId)) needsEnvelope++;
    if (t.date > end) continue;
    for (const { envelopeId, amount } of pieces) {
      if (envelopeId === 'income') {
        income += amount;
        if (t.date >= week) incomeThisWeek += amount;
        else carriedIn += amount;
        continue;
      }
      const row = rows.get(envelopeId);
      if (!row) continue; // unfiled, a transfer, or an envelope that's gone
      row.available += amount;
      if (t.date >= week) row.spent -= amount;
    }
  }

  for (const row of rows.values()) {
    for (const key of Object.keys(row)) row[key] = round2(row[key]);
  }
  return {
    leftToAssign: round2(income - assignedTotal),
    assignedLater: round2(assignedLater),
    carriedIn: round2(carriedIn),
    incomeThisWeek: round2(incomeThisWeek),
    needsEnvelope,
    rows,
  };
}

// ---------- Side business ----------

// Divides a job's payment three ways by percentage: the business, family
// savings, and personal pay (whatever percentage is left over). Family
// savings absorbs the odd cent from rounding, so the three always add back
// up to the total exactly.
export function splitJob(total, percents) {
  const amount = Number(total) || 0;
  const b = Number(percents.business) || 0;
  const f = Number(percents.family) || 0;
  const business = round2((amount * b) / 100);
  const personal = round2((amount * Math.max(0, 100 - b - f)) / 100);
  return { business, family: round2(amount - business - personal), personal };
}

// ---------- Bills ----------

// A bill remembers when it's next due and how often it repeats: every 1,
// 3, 6 or 12 months, or every so many days (7 = weekly, 14 = every two
// weeks). Paying it moves the due date forward.
export function dueAfter(bill) {
  if (bill.monthDays?.length) {
    const next = addDays(bill.nextDue, 1);
    return occurrences(next, bill, next, addDays(next, 62))[0];
  }
  if (Number(bill.days) > 0) return addDays(bill.nextDue, Number(bill.days));
  return addMonths(bill.nextDue, Number(bill.every) || 1, Number(bill.day) || Number(bill.nextDue.slice(8)));
}

// What a bill comes to per month. A bill every two weeks is paid 26 times
// a year, so it costs a little more than two payments a month.
export function billMonthly(bill) {
  const amount = Number(bill.amount) || 0;
  if (bill.monthDays?.length) return round2(amount * bill.monthDays.length);
  if (Number(bill.days) > 0) return round2((amount * (364 / Number(bill.days))) / 12); // 364 days = 52 weeks
  return round2(amount / (Number(bill.every) || 1));
}

// For a bill whose amount changes (utilities), the best guess at the next
// one: the average of the last three paid.
export function billEstimate(history) {
  const recent = (history || []).slice(-3);
  if (recent.length === 0) return null;
  return round2(recent.reduce((sum, h) => sum + Number(h.amount), 0) / recent.length);
}

// Looks for a transaction that is probably this bill being paid: money out
// of the bill's envelope, within ten days of the due date, and not one
// already counted. If other bills share the envelope, the amount has to
// match too, so one bill's payment isn't mistaken for another's.
export function findPayment(bill, transactions, sharesEnvelope) {
  if (!bill.envelopeId) return null;
  let best = null;
  for (const t of transactions) {
    if (t.id === bill.lastTxId || t.date <= (bill.lastPaid || '')) continue;
    const gap = Math.abs(Date.parse(t.date) - Date.parse(bill.nextDue)) / 86400000;
    // Ten days either side, or less for a bill that comes round more often
    // than that, so one period's payment isn't taken for the next.
    const reach = bill.monthDays?.length > 1 ? 6 : Number(bill.days) > 0 ? Math.min(10, Math.floor(Number(bill.days) / 2) - 1) : 10;
    if (gap > reach) continue;
    const paid = -parts(t).filter((p) => p.envelopeId === bill.envelopeId).reduce((sum, p) => sum + p.amount, 0);
    if (!(paid > 0)) continue;
    const expected = Number(bill.amount) || 0;
    const close = expected > 0 && Math.abs(paid - expected) <= Math.max(1, expected * 0.05);
    if ((sharesEnvelope || !bill.variable) && !close) continue;
    if (!best || gap < best.gap) best = { tx: t, amount: round2(paid), gap };
  }
  return best;
}

// What an envelope needs each month. If bills are paid from it, they decide:
// their amounts, spread over how often each comes around (a $72 bill every
// 3 months is $24 a month). Otherwise it's the target typed on the envelope.
// Returns a map of envelope id -> { amount, bills: [the bills behind it] }.
export function monthlyTargets(envelopes, bills) {
  const byEnvelope = new Map();
  for (const b of bills) {
    if (!b.envelopeId || !(Number(b.amount) > 0)) continue;
    if (!byEnvelope.has(b.envelopeId)) byEnvelope.set(b.envelopeId, []);
    byEnvelope.get(b.envelopeId).push(b);
  }
  const targets = new Map();
  for (const e of envelopes) {
    const own = byEnvelope.get(e.id) || [];
    const amount = own.length
      ? round2(own.reduce((sum, b) => sum + billMonthly(b), 0))
      : Number(e.plan) || 0;
    targets.set(e.id, { amount, bills: own });
  }
  return targets;
}

// ---------- Debt payoff ----------

// A debt's balance is whatever the last statement said, minus payments made
// since then from the envelope it's linked to. Interest isn't added, so
// this drifts until the balance is updated from the next statement.
export function debtStatus(debt, transactions) {
  let paid = 0;
  if (debt.envelopeId) {
    for (const t of transactions) {
      // Count payments after the balance was entered. On that same day,
      // count only ones typed in afterwards; a same-day bank import is
      // assumed to be in the balance already.
      const sameDayLater = t.date === debt.asOf && !t.importKey && (t.created ?? 0) > (debt.asOfAt ?? Infinity);
      if (t.date <= (debt.asOf || '') && !sameDayLater) continue;
      for (const p of parts(t)) if (p.envelopeId === debt.envelopeId) paid -= p.amount;
    }
  }
  paid = round2(Math.max(0, paid));
  return { paid, balance: round2(Math.max(0, (Number(debt.balance) || 0) - paid)) };
}

//
// Simulates paying every minimum each month, plus any extra, aimed at one
// debt at a time. When a debt is paid off its payment rolls to the next.
//   snowball  = smallest balance first (Dave Ramsey's method)
//   avalanche = highest interest rate first
// apr is a percent, e.g. 26.49.

export function payoffPlan(debts, extra, strategy) {
  const work = debts
    .filter((d) => Number(d.balance) > 0)
    .map((d) => ({
      id: d.id,
      name: d.name,
      balance: Number(d.balance),
      rate: (Number(d.apr) || 0) / 100 / 12,
      min: Number(d.minPayment) || 0,
    }));
  work.sort(
    strategy === 'snowball'
      ? (a, b) => a.balance - b.balance
      : (a, b) => b.rate - a.rate || a.balance - b.balance
  );

  const monthly = work.reduce((sum, d) => sum + d.min, 0) + (Number(extra) || 0);
  const attack = work.map((d) => d.id); // which debt gets the extra money, in turn
  const order = [];
  let totalInterest = 0;
  let months = 0;

  while (work.some((d) => d.balance > 0)) {
    if (++months > 720) return { never: true, monthly: round2(monthly), attack };
    let pool = monthly;
    for (const d of work) {
      if (d.balance <= 0) continue;
      const interest = d.balance * d.rate;
      totalInterest += interest;
      d.balance += interest;
      const pay = Math.min(d.min, d.balance, pool);
      d.balance -= pay;
      pool -= pay;
    }
    for (const d of work) {
      if (d.balance <= 0 || pool <= 0) continue;
      const pay = Math.min(pool, d.balance);
      d.balance -= pay;
      pool -= pay;
    }
    for (const d of work) {
      if (d.balance < 0.005 && !d.done) {
        d.balance = 0;
        d.done = true;
        order.push({ id: d.id, name: d.name, month: months });
      }
    }
  }
  return { months, totalInterest: round2(totalInterest), order, monthly: round2(monthly), attack };
}

// ---------- Reading bank files ----------

// Splits CSV text into rows of cells, handling quoted cells with commas.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

function parseDate(text) {
  const s = String(text).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?!\d)/);
  if (m) {
    const year = m[3].length === 2 ? '20' + m[3] : m[3];
    return `${year}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  return null;
}

function parseAmount(text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s) || s.includes('-');
  const n = parseFloat(s.replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

// Turns a bank's CSV into { date, payee, amount } rows. Money out is
// negative. Works out which columns are which from the header names.
export function readBankCsv(text) {
  const rows = parseCsv(text);
  const headerIndex = rows.findIndex((r) => r.some((c) => /date/i.test(c)));
  if (headerIndex < 0) return { error: "Couldn't find a Date column in this file." };
  const header = rows[headerIndex].map((c) => c.trim().toLowerCase());
  const find = (...patterns) => {
    for (const p of patterns) {
      const i = header.findIndex((c) => p.test(c));
      if (i >= 0) return i;
    }
    return -1;
  };

  const dateCol = find(/^(transaction|trans\.?|posting|posted) ?date$/, /date/);
  const payeeCol = find(/description/, /payee|merchant/, /name|memo|details/);
  const amountCol = find(/^amount$/, /amount/);
  const debitCol = find(/debit|withdrawal/);
  const creditCol = find(/credit|deposit/);
  if (payeeCol < 0) return { error: "Couldn't find a Description column in this file." };
  if (amountCol < 0 && debitCol < 0 && creditCol < 0) {
    return { error: "Couldn't find an Amount column in this file." };
  }

  const out = [];
  const seen = new Map();
  for (const r of rows.slice(headerIndex + 1)) {
    const date = parseDate(r[dateCol]);
    let amount;
    if (amountCol >= 0) amount = parseAmount(r[amountCol]);
    else {
      const debit = Math.abs(parseAmount(r[debitCol]) || 0);
      const credit = Math.abs(parseAmount(r[creditCol]) || 0);
      amount = debit || credit ? credit - debit : null;
    }
    if (!date || amount === null) continue;
    const payee = (r[payeeCol] || '').trim().replace(/\s+/g, ' ');
    // The same purchase twice in one day is real, so number repeats. The
    // key lets a later import recognise rows it has already brought in.
    const base = `${date}|${Math.abs(amount).toFixed(2)}|${payee}`;
    const count = (seen.get(base) || 0) + 1;
    seen.set(base, count);
    out.push({ date, payee, amount, importKey: `${base}|${count}` });
  }
  if (out.length === 0) return { error: 'No transactions found in this file.' };
  return { rows: out };
}

// A simplified payee name used to remember "this store goes in that
// envelope": "KROGER #432 NEWNAN GA" and "Kroger #118 Newnan" both become
// "KROGER NEWNAN".
export function payeeKey(payee) {
  return String(payee || '')
    .toUpperCase()
    .replace(/[^A-Z ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .join(' ');
}

// ---------- Repeating dates ----------

// Every date something repeating lands on between `from` and `to`.
// `first` is any one date it falls on; `repeat` is { days } (7 = weekly,
// 14 = every two weeks), { every, day } in months, or { monthDays } for
// fixed days of every month.
export function occurrences(first, repeat, from, to) {
  const out = [];
  // Fixed days of the month, such as the 15th and the last day. A day past
  // the end of a month (31 in February) means its last day.
  if (Array.isArray(repeat.monthDays) && repeat.monthDays.length > 0) {
    const daysOfMonth = [...repeat.monthDays].sort((a, b) => a - b);
    for (let month = from.slice(0, 7); month <= to.slice(0, 7); month = addMonths(month + '-01', 1).slice(0, 7)) {
      for (const d of daysOfMonth) {
        const date = addMonths(month + '-01', 0, d);
        if (date >= from && date <= to && !out.includes(date)) out.push(date);
      }
    }
    return out;
  }
  const days = Number(repeat.days) || 0;
  let cur = first;
  if (days > 0) {
    const gap = Math.round((Date.parse(from) - Date.parse(first)) / 86400000);
    cur = addDays(first, Math.ceil(gap / days) * days);
    for (; cur <= to; cur = addDays(cur, days)) out.push(cur);
    return out;
  }
  const every = Number(repeat.every) || 1;
  const day = Number(repeat.day) || Number(first.slice(8));
  while (cur > from) cur = addMonths(cur, -every, day);
  while (cur < from) cur = addMonths(cur, every, day);
  for (; cur <= to; cur = addMonths(cur, every, day)) out.push(cur);
  return out;
}

// ---------- Paycheck planning ----------

// Lines up bills against paydays: for each pay period (one payday up to the
// day before the next), which bills fall due and what's left afterwards.
// Starts with the period we're in now. Bills already overdue are put in
// the current period, since that's the money that has to pay them.
export function paycheckPlan(paychecks, bills, now, horizonDays = 42) {
  const end = addDays(now, horizonDays);
  const byDate = new Map();
  for (const p of paychecks) {
    if (!(Number(p.amount) > 0) || (!p.nextDate && !p.monthDays?.length)) continue;
    for (const date of occurrences(p.nextDate || now, p, addDays(now, -35), end)) {
      // A paycheck can have a first and a last payday, for when a pay
      // schedule changes: end the old one and start the new one.
      if ((p.starts && date < p.starts) || (p.ends && date > p.ends)) continue;
      const day = byDate.get(date) || byDate.set(date, { date, amount: 0, names: [] }).get(date);
      day.amount += Number(p.amount);
      day.names.push(p.name);
    }
  }
  const paydays = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  if (paydays.length === 0) return [];
  let start = 0;
  paydays.forEach((p, i) => { if (p.date <= now) start = i; });

  const periods = [];
  for (let i = start; i < paydays.length; i++) {
    const from = paydays[i].date;
    const until = i + 1 < paydays.length ? addDays(paydays[i + 1].date, -1) : end;
    const due = [];
    for (const b of bills) {
      const amount = Number(b.amount) || 0;
      if (!b.nextDue || amount <= 0) continue;
      if (i === start && b.nextDue < from) due.push({ id: b.id, name: b.name, amount, date: b.nextDue, overdue: b.nextDue < now });
      for (const date of occurrences(b.nextDue, b, from, until)) {
        if (date >= b.nextDue) due.push({ id: b.id, name: b.name, amount, date, overdue: date < now });
      }
    }
    due.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const billsTotal = round2(due.reduce((sum, d) => sum + d.amount, 0));
    periods.push({ from, until, amount: round2(paydays[i].amount), names: paydays[i].names, bills: due, billsTotal, left: round2(paydays[i].amount - billsTotal), current: i === start && from <= now });
  }
  return periods;
}

// ---------- Savings goals ----------

// How an envelope is doing against a goal of { amount, date } (the date is
// optional). With a date, says how much to set aside each week to make it.
export function goalStatus(goal, available, now) {
  const target = Number(goal?.amount) || 0;
  if (target <= 0) return null;
  const have = Math.max(0, Number(available) || 0);
  const remaining = round2(Math.max(0, target - have));
  const status = { target, remaining, share: Math.min(1, have / target), reached: remaining === 0, perWeek: null, perMonth: null, weeksLeft: null, late: false };
  if (goal.date && !status.reached) {
    const days = Math.round((Date.parse(goal.date) - Date.parse(now)) / 86400000);
    status.late = days < 0;
    status.weeksLeft = Math.max(1, Math.ceil(days / 7));
    status.perWeek = round2(remaining / status.weeksLeft);
    status.perMonth = round2(remaining / Math.max(1, Math.ceil(days / 30.44)));
  }
  return status;
}

// ---------- Reports ----------

// The `count` months ending with `month`, oldest first: ["2026-09", ...].
export function monthsEnding(month, count) {
  return Array.from({ length: count }, (_, i) => addMonths(month + '-01', i - count + 1).slice(0, 7));
}

// Income and spending month by month, broken down by group and envelope,
// plus where the money went (top payees). Refunds count against spending.
// Transfers and anything not yet filed are left out.
export function monthlyReport(envelopes, transactions, months) {
  const wanted = new Set(months);
  const envelope = new Map(envelopes.map((e) => [e.id, e]));
  const totals = new Map(months.map((m) => [m, { month: m, income: 0, spent: 0 }]));
  const groups = new Map();
  const payees = new Map(months.map((m) => [m, new Map()]));

  for (const t of transactions) {
    const month = (t.date || '').slice(0, 7);
    if (!wanted.has(month)) continue;
    for (const p of parts(t)) {
      if (p.envelopeId === 'income') {
        totals.get(month).income += p.amount;
        continue;
      }
      const e = envelope.get(p.envelopeId);
      if (!e) continue;
      const spent = -p.amount;
      totals.get(month).spent += spent;
      const groupName = e.group || 'Other';
      const group = groups.get(groupName) || groups.set(groupName, { name: groupName, byMonth: {}, envelopes: new Map() }).get(groupName);
      group.byMonth[month] = (group.byMonth[month] || 0) + spent;
      const row = group.envelopes.get(e.id) || group.envelopes.set(e.id, { id: e.id, name: e.name, byMonth: {} }).get(e.id);
      row.byMonth[month] = (row.byMonth[month] || 0) + spent;
      const who = (t.payee || 'Unnamed').trim();
      payees.get(month).set(who, (payees.get(month).get(who) || 0) + spent);
    }
  }

  const tidy = (byMonth) => Object.fromEntries(Object.entries(byMonth).map(([m, v]) => [m, round2(v)]));
  return {
    months: months.map((m) => {
      const t = totals.get(m);
      return { month: m, income: round2(t.income), spent: round2(t.spent), net: round2(t.income - t.spent) };
    }),
    groups: [...groups.values()].map((g) => ({ name: g.name, byMonth: tidy(g.byMonth), envelopes: [...g.envelopes.values()].map((e) => ({ ...e, byMonth: tidy(e.byMonth) })) })),
    payees: Object.fromEntries(months.map((m) => [m, [...payees.get(m)].map(([payee, spent]) => ({ payee, spent: round2(spent) })).filter((p) => p.spent > 0).sort((a, b) => b.spent - a.spent)])),
  };
}

// ---------- Spotting bills in the transactions ----------

// Looks for payments to the same place at a steady rhythm (weekly, every
// two weeks, monthly, quarterly, yearly) that aren't set up as bills yet.
// Two payments are enough when the amounts match; if the amount varies it
// takes three, and only monthly or slower, so regular grocery runs and
// fill-ups don't get mistaken for bills.
const RHYTHMS = [
  { min: 6, max: 8, repeat: { days: 7 }, label: 'every week' },
  { min: 13, max: 16, repeat: { days: 14 }, label: 'every 2 weeks' },
  { min: 26, max: 34, repeat: { every: 1 }, label: 'every month' },
  { min: 84, max: 96, repeat: { every: 3 }, label: 'every 3 months' },
  { min: 355, max: 375, repeat: { every: 12 }, label: 'every year' },
];

// A single payment can be enough when it's plainly the kind of thing that
// comes every month: the bank labelled it a utility, rent, a loan,
// insurance or a gym, or the name says as much. These are offered as
// monthly bills after the first charge, without waiting for a second.
const BILL_NAMES = /\b(electric|energy|power|utilit\w*|water|sewer|internet|broadband|wireless|insurance|mortgage|loan|netflix|hulu|spotify|disney|youtube|icloud|verizon|t-mobile|xfinity|comcast|spectrum|geico|state farm|progressive|allstate)\b|at&t/i;
export function looksLikeBill(t) {
  const label = t.category || '';
  if (label === 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT') return false; // paying a card isn't a new bill
  if (label.startsWith('RENT_AND_UTILITIES_') || label.startsWith('LOAN_PAYMENTS_') || label === 'GENERAL_SERVICES_INSURANCE' || label === 'PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS') return true;
  return BILL_NAMES.test(t.payee || '');
}

export function suggestBills(transactions, bills, dismissed, now) {
  const taken = new Set([...bills.flatMap((b) => [payeeKey(b.payTo), payeeKey(b.name)]), ...(dismissed || [])].filter(Boolean));
  const paidByBill = new Set(bills.map((b) => b.lastTxId).filter(Boolean));
  const groups = new Map();
  for (const t of transactions) {
    const key = payeeKey(t.payee);
    if (!key || !(t.amount < 0) || t.envelopeId === 'transfer' || t.envelopeId === 'income' || /^balance correction$/i.test(t.payee || '')) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }

  const out = [];
  for (const [key, list] of groups) {
    // Already a bill if the names line up, even loosely: a bill called
    // "Netflix" covers payments to "NETFLIX.COM".
    const known = [...taken].some((k) => (key + ' ').startsWith(k + ' ') || (k + ' ').startsWith(key + ' '));
    if (known || list.some((t) => paidByBill.has(t.id))) continue;
    list.sort((a, b) => (a.date < b.date ? -1 : 1));
    const amounts = list.map((t) => -t.amount);
    let rhythm;
    let steady = true;
    // Paid just once, recently, and it's the kind of thing that's a bill.
    const first = list.length === 1 && !list[0].pending && list[0].date >= addDays(now, -45) && list[0].date <= now && looksLikeBill(list[0]);
    if (first) rhythm = { repeat: { every: 1 }, label: 'probably every month' };
    else {
      if (list.length < 2) continue;
      const gaps = list.slice(1).map((t, i) => Math.round((Date.parse(t.date) - Date.parse(list[i].date)) / 86400000));
      rhythm = RHYTHMS.find((r) => gaps.every((g) => g >= r.min && g <= r.max));
      if (!rhythm) continue;
      steady = Math.max(...amounts) - Math.min(...amounts) <= Math.max(1, Math.min(...amounts) * 0.02);
      if (!steady && (list.length < 3 || rhythm.repeat.days)) continue;
    }

    const last = list.at(-1);
    // A bill paid from an envelope already used by another bill is probably
    // that bill under a different name.
    const envelopeId = last.envelopeId && last.envelopeId !== 'split' ? last.envelopeId : '';
    if (envelopeId && bills.some((b) => b.envelopeId === envelopeId)) continue;
    const bill = { nextDue: last.date, day: Number(last.date.slice(8)), days: 0, every: 1, ...rhythm.repeat };
    while (bill.nextDue < now || (first && bill.nextDue === last.date)) bill.nextDue = dueAfter(bill);
    out.push({
      key,
      name: last.payee,
      amount: steady ? round2(amounts.at(-1)) : round2(amounts.slice(-3).reduce((a, b) => a + b, 0) / Math.min(3, amounts.length)),
      variable: !steady,
      label: rhythm.label,
      count: list.length,
      first,
      lastPaid: last.date,
      envelopeId,
      accountId: last.accountId || '',
      fromBank: !!(last.plaidId || last.importKey),
      ...bill,
    });
  }
  return out.sort((a, b) => b.amount - a.amount);
}

// ---------- Price changes ----------

// Regular payments whose amount has just changed after holding steady:
// "Netflix went from $8.99 to $9.99". Needs at least three payments at a
// steady rhythm, the earlier ones all the same, and a recent last one.
export function priceChanges(transactions, now) {
  const groups = new Map();
  for (const t of transactions) {
    const key = payeeKey(t.payee);
    if (!key || !(t.amount < 0) || t.envelopeId === 'transfer' || t.envelopeId === 'income') continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  const out = [];
  for (const list of groups.values()) {
    if (list.length < 3) continue;
    list.sort((a, b) => (a.date < b.date ? -1 : 1));
    const gaps = list.slice(1).map((t, i) => Math.round((Date.parse(t.date) - Date.parse(list[i].date)) / 86400000));
    if (!RHYTHMS.some((r) => gaps.every((g) => g >= r.min && g <= r.max))) continue;
    const last = list.at(-1);
    const earlier = list.slice(0, -1).map((t) => -t.amount);
    const was = earlier.at(-1);
    const steady = Math.max(...earlier) - Math.min(...earlier) <= Math.max(0.05, was * 0.01);
    const change = round2(-last.amount - was);
    if (!steady || Math.abs(change) < Math.max(0.5, was * 0.02)) continue;
    if (Date.parse(now) - Date.parse(last.date) > 45 * 86400000) continue;
    out.push({ name: last.payee, was: round2(was), now: round2(-last.amount), change, date: last.date });
  }
  return out.sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
}

// ---------- Net worth ----------

// What the family has in its accounts (cards left out; they're counted as
// debts) minus what it owes, right now.
export function netWorth(accounts, transactions, debts) {
  const balances = accountBalances(accounts, transactions);
  const cash = round2(accounts.filter((a) => a.type !== 'credit').reduce((sum, a) => sum + balances.get(a.id), 0));
  const owed = round2(debts.reduce((sum, d) => sum + debtStatus(d, transactions).balance, 0));
  return { cash, owed, net: round2(cash - owed) };
}

// ---------- Income that's expected but hasn't arrived ----------

// Paychecks due between `from` and `to` that haven't come in yet. A payday
// in the last few days counts as arrived once there's an income
// transaction of about the right size near it; until then it's still
// expected. Paydays more than three days past with nothing to show are
// dropped, so a missed or renamed deposit doesn't sit here for ever.
export function expectedIncome(paychecks, transactions, from, to, now) {
  const income = transactions.filter((t) => t.envelopeId === 'income' && t.amount > 0);
  const used = new Set();
  const out = [];
  const earliest = addDays(now, -3) > from ? addDays(now, -3) : from;
  for (const p of paychecks) {
    const amount = Number(p.amount) || 0;
    if (amount <= 0 || (!p.nextDate && !p.monthDays?.length)) continue;
    for (const date of occurrences(p.nextDate || now, p, earliest, to)) {
      if ((p.starts && date < p.starts) || (p.ends && date > p.ends)) continue;
      if (date <= now) {
        const arrived = income.find((t) => !used.has(t.id) && Math.abs(Date.parse(t.date) - Date.parse(date)) <= 3 * 86400000 && Math.abs(t.amount - amount) <= amount * 0.1);
        if (arrived) {
          used.add(arrived.id);
          continue;
        }
      }
      out.push({ date, name: p.name, amount: round2(amount) });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

// ---------- Getting to the next payday ----------

// Is there enough in the bank for the bills that fall due before the next
// paycheck? Returns the next payday, those bills, and what would be left.
// A bill due on payday itself is left to that paycheck. Returns null when
// no paydays are set up or none is coming in the next six weeks.
export function untilPayday(paychecks, bills, transactions, cash, now) {
  // Start a few days back, so a paycheck that's running late still counts
  // as the next one until it lands.
  const next = expectedIncome(paychecks, transactions, addDays(now, -3), addDays(now, 45), now)[0];
  if (!next) return null;
  const cutoff = next.date > now ? next.date : addDays(now, 1);
  const due = bills
    .filter((b) => b.nextDue && Number(b.amount) > 0 && b.nextDue < cutoff)
    .map((b) => ({ id: b.id, name: b.name, amount: Number(b.amount), date: b.nextDue, overdue: b.nextDue < now }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const billsTotal = round2(due.reduce((sum, b) => sum + b.amount, 0));
  return { next, late: next.date < now, days: Math.max(0, Math.round((Date.parse(next.date) - Date.parse(now)) / 86400000)), bills: due, billsTotal, cash: round2(cash), left: round2(cash - billsTotal) };
}

// ---------- Is this period's leftover already needed later? ----------

// `left` is what this period will have left once its expected pay is in.
// `assignments` are those dated after the period and `pay` the paychecks
// expected after it; `periodEndOf(date)` says which week or month a date
// falls in. Walks forward one period at a time and returns how much of
// `left` the later plans lean on: the deepest any later period would dip
// below zero without it, never more than `left` itself.
export function neededLater(left, assignments, pay, periodEndOf) {
  const byPeriod = new Map();
  const add = (date, amount) => byPeriod.set(periodEndOf(date), (byPeriod.get(periodEndOf(date)) || 0) + amount);
  for (const a of assignments) add(a.week, -(Number(a.amount) || 0));
  const last = assignments.reduce((max, a) => (periodEndOf(a.week) > max ? periodEndOf(a.week) : max), '');
  for (const p of pay) if (p.date <= last) add(p.date, p.amount);
  let running = 0;
  let lowest = 0;
  for (const key of [...byPeriod.keys()].sort()) {
    running += byPeriod.get(key);
    if (running < lowest) lowest = running;
  }
  return round2(Math.min(Math.max(0, left), -lowest)) + 0; // + 0 turns -0 into 0
}

// The first later week or month whose plan comes up short even after the
// pay expected by then, or null when every planned period is covered.
// Arguments are as for neededLater; `end` is that period's last day.
export function firstShortfall(left, assignments, pay, periodEndOf) {
  const byPeriod = new Map();
  const add = (date, amount) => byPeriod.set(periodEndOf(date), (byPeriod.get(periodEndOf(date)) || 0) + amount);
  for (const a of assignments) add(a.week, -(Number(a.amount) || 0));
  const last = assignments.reduce((max, a) => (periodEndOf(a.week) > max ? periodEndOf(a.week) : max), '');
  for (const p of pay) if (p.date <= last) add(p.date, p.amount);
  let running = Number(left) || 0;
  for (const end of [...byPeriod.keys()].sort()) {
    running += byPeriod.get(end);
    if (running < -0.004) return { end, short: round2(-running) };
  }
  return null;
}

// ---------- Remembering where each payee goes ----------

// Which envelope a payee's transaction belongs in, going by where the
// family filed that payee before. `rule` is what's remembered for the
// payee: `choices` is the last dozen filings, each { e: envelope, a: amount }.
//   - Always the same envelope: that one.
//   - Different envelopes (AT&T for phones AND internet): the one whose past
//     amounts this one matches, but only when it's clear-cut: within 5% of
//     one envelope's amounts and nowhere near (25%) any other's.
//   - Otherwise none: better to ask than to guess wrong.
// `options` lists the envelopes used before, most recent first, to offer as
// one-tap choices.
export function pickEnvelope(rule, amount) {
  if (!rule) return { envelopeId: '', options: [] };
  const choices = rule.choices?.length ? rule.choices : rule.envelopeId ? [{ e: rule.envelopeId, a: 0 }] : [];
  const options = [...new Set(choices.map((c) => c.e).reverse())];
  if (options.length <= 1) return { envelopeId: options[0] || '', options };
  const size = Math.abs(Number(amount) || 0);
  const near = (c, share) => c.a > 0 && Math.abs(c.a - size) <= Math.max(0.5, size * share);
  const close = [...new Set(choices.filter((c) => near(c, 0.05)).map((c) => c.e))];
  const clear = close.length === 1 && !choices.some((c) => c.e !== close[0] && near(c, 0.25));
  return { envelopeId: clear ? close[0] : '', options };
}

// The rule for a payee after one more filing: the newest choice is added
// and only the last dozen are kept, so old habits fade.
export function rememberChoice(rule, key, envelopeId, amount) {
  const choices = [...(rule?.choices || []), { e: envelopeId, a: round2(Math.abs(Number(amount) || 0)) }].slice(-12);
  return { ...rule, key, envelopeId, choices };
}

// ---------- Merging one envelope into another ----------

// Everything that pointed at envelope `fromId` is pointed at `toId`
// instead: transactions (and the pieces of split ones), budget amounts,
// bills, debts, each person's pocket-money choice and the remembered
// payees. `data` holds the records by kind. Returns the changed records as
// [kind, record] pairs, ending with the two envelopes: the one kept takes
// on the other's monthly target, and the other is put away.
export function mergeEnvelope(data, fromId, toId) {
  const changes = [];
  const swap = (id) => (id === fromId ? toId : id);
  for (const t of data.tx || []) {
    const splits = t.splits?.map((p) => ({ ...p, envelopeId: swap(p.envelopeId) }));
    if (t.envelopeId === fromId || t.splits?.some((p) => p.envelopeId === fromId)) changes.push(['tx', { ...t, envelopeId: swap(t.envelopeId), ...(splits ? { splits } : {}) }]);
  }
  for (const kind of ['assign', 'bill', 'debt', 'person']) {
    for (const r of data[kind] || []) if (r.envelopeId === fromId) changes.push([kind, { ...r, envelopeId: toId }]);
  }
  for (const r of data.rule || []) {
    if (r.envelopeId !== fromId && !r.choices?.some((c) => c.e === fromId)) continue;
    changes.push(['rule', { ...r, envelopeId: swap(r.envelopeId), ...(r.choices ? { choices: r.choices.map((c) => ({ ...c, e: swap(c.e) })) } : {}) }]);
  }
  const from = (data.envelope || []).find((e) => e.id === fromId);
  const to = (data.envelope || []).find((e) => e.id === toId);
  if (from && to) {
    changes.push(['envelope', { ...to, plan: round2((Number(to.plan) || 0) + (Number(from.plan) || 0)) }]);
    changes.push(['envelope', { ...from, archived: true }]);
  }
  return changes;
}

// ---------- Applying a prepared list of changes ----------

// A "changes plan" is a small file listing tidy-ups to make in one go:
//   { do: 'merge', from: [ids], to: id }      fold envelopes into another
//   { do: 'set', id, name, group }            rename or regroup an envelope
//   { do: 'archive', id }                     put away an unused envelope
//   { do: 'refile', tx: id, envelopeId }      file a transaction elsewhere
// It is worked through against the data as it is NOW, so anything added
// since the plan was written is carried along. A step that no longer makes
// sense (the envelope is gone, or one to be put away has been used) is
// skipped and says so. Returns the records to save, as [kind, record]
// pairs, and a plain-language line for every step.
export function applyPlan(data, plan) {
  const kinds = ['envelope', 'tx', 'assign', 'bill', 'debt', 'person', 'rule'];
  const now = Object.fromEntries(kinds.map((kind) => [kind, new Map((data[kind] || []).map((r) => [r.id, r]))]));
  const changed = new Map(); // id -> [kind, record]: the last word on each record
  const put = (kind, record) => { now[kind].set(record.id, record); changed.set(record.id, [kind, record]); };
  const envelope = (id) => { const e = now.envelope.get(id); return e && !e.archived ? e : null; };
  const lines = [];
  const skip = (why) => lines.push({ text: why, skipped: true });

  for (const step of plan.steps || []) {
    if (step.do === 'merge') {
      const to = envelope(step.to);
      const from = (step.from || []).filter((id) => id !== step.to && envelope(id));
      if (!to) { skip(`Skipped a merge: the envelope to merge into is no longer there.`); continue; }
      if (!from.length) { skip(`Skipped merging into "${to.name}": the others are already gone.`); continue; }
      const names = from.map((id) => envelope(id).name);
      for (const id of from) {
        const snapshot = Object.fromEntries(kinds.map((kind) => [kind, [...now[kind].values()]]));
        for (const [kind, record] of mergeEnvelope(snapshot, id, step.to)) put(kind, record);
      }
      lines.push({ text: `Merge ${names.map((n) => `"${n}"`).join(', ')} into "${to.name}".` });
    } else if (step.do === 'set') {
      const e = envelope(step.id);
      if (!e) { skip(`Skipped a rename: that envelope is no longer there.`); continue; }
      const next = { ...e, ...(step.name ? { name: step.name } : {}), ...(step.group !== undefined ? { group: step.group } : {}) };
      if (next.name === e.name && (next.group || '') === (e.group || '')) continue;
      put('envelope', next);
      lines.push({ text: next.name !== e.name ? `Rename "${e.name}" to "${next.name}"${(next.group || '') !== (e.group || '') ? `, in ${next.group}` : ''}.` : `Move "${e.name}" to ${next.group}.` });
    } else if (step.do === 'archive') {
      const e = envelope(step.id);
      if (!e) continue; // already gone: nothing to say
      const used = [...now.tx.values()].some((t) => t.envelopeId === e.id || t.splits?.some((p) => p.envelopeId === e.id)) ||
        [...now.assign.values()].some((a) => a.envelopeId === e.id && Number(a.amount)) ||
        [...now.bill.values(), ...now.debt.values()].some((r) => r.envelopeId === e.id);
      if (used) { skip(`Kept "${e.name}": it has been used since this plan was written.`); continue; }
      put('envelope', { ...e, archived: true });
      lines.push({ text: `Remove "${e.name}" (never used).` });
    } else if (step.do === 'refile') {
      const t = now.tx.get(step.tx);
      if (!t) { skip('Skipped re-filing a transaction: it is no longer there.'); continue; }
      if (t.envelopeId === step.envelopeId && !t.splits) continue;
      const { splits, ...rest } = t;
      put('tx', { ...rest, envelopeId: step.envelopeId });
      // Remember the choice, so the next one like it isn't filed the old way.
      const key = payeeKey(t.payee);
      const rule = [...now.rule.values()].find((r) => r.key === key);
      if (key && rule) put('rule', rememberChoice(rule, key, step.envelopeId, t.amount));
      const label = step.envelopeId === 'income' ? 'Income' : step.envelopeId === 'transfer' ? 'Transfer' : envelope(step.envelopeId)?.name || 'another envelope';
      lines.push({ text: `File ${t.payee || 'a transaction'} (${t.date}, ${Math.abs(t.amount).toFixed(2)}) under ${label}.` });
    }
  }
  return { changes: [...changed.values()], lines };
}

// ---------- Funding a paycheck ----------

// When a paycheck lands, how much of it should go into each envelope so
// the money is there when each bill comes around.
//
// The idea is to set money aside evenly instead of all at once: a $600
// bill six paydays away asks for about $100 from each of them. Bigger
// paychecks carry a bigger share. An envelope that's behind catches up:
// whatever its bills still need is spread over the paydays left.
//   - An envelope that pays bills: enough to stay on track for every bill
//     in the coming year, counting what it already holds.
//   - An envelope with a monthly target (groceries, gas): this paycheck's
//     share of a month's pay, of that target.
//   - An envelope saving toward a goal with a date: spread over the paydays
//     before that date.
// `have` maps envelope id -> what's already set aside in it. `pool` is the
// money there is to hand out. When it won't stretch, bills due before the
// next payday come first, then everyday spending, then bills further off
// (soonest first), then goals; anything unmet is reported as `short`.
// Returns null until a payday has come around.
// `assignments` and `periodStart` (the first day of the budget week or
// month a date falls in) let it see what has already been put into an
// everyday envelope since this payday, so money assigned by hand isn't
// asked for a second time.
export function fundingPlan({ envelopes, bills, paychecks, have, pool, now, assignments = [], periodStart = (date) => date }) {
  const horizon = addDays(now, 366);
  const byDate = new Map();
  for (const p of paychecks) {
    if (!(Number(p.amount) > 0) || (!p.nextDate && !p.monthDays?.length)) continue;
    for (const date of occurrences(p.nextDate || now, p, addDays(now, -35), horizon)) {
      if ((p.starts && date < p.starts) || (p.ends && date > p.ends)) continue;
      const day = byDate.get(date) || byDate.set(date, { date, amount: 0, names: [] }).get(date);
      day.amount += Number(p.amount);
      day.names.push(p.name);
    }
  }
  const paydays = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  const current = paydays.filter((p) => p.date <= now).at(-1);
  if (!current) return null;
  const later = paydays.filter((p) => p.date > now);
  const next = later[0] || null;
  // This paycheck's share of all the pay arriving by a date, and how many
  // paydays that is (this one included). A bill due on a payday is left
  // for that paycheck to help with, as elsewhere in the app.
  const through = (date) => later.filter((p) => p.date <= date);
  const share = (date) => current.amount / (current.amount + through(date).reduce((sum, p) => sum + p.amount, 0));
  // A typical month's pay: a year of paydays, divided by twelve.
  const yearEnd = addDays(current.date, 363);
  const monthlyPay = paydays.filter((p) => p.date >= current.date && p.date <= yearEnd).reduce((sum, p) => sum + p.amount, 0) / 12;

  // Everyday envelopes are judged over the budget week or month this
  // payday fell in: the pay that has arrived in it so far, against what
  // has been assigned in it so far.
  const since = periodStart(current.date);
  const paidSince = paydays.filter((p) => p.date >= since && p.date <= now).reduce((sum, p) => sum + p.amount, 0);
  const assignedSince = new Map();
  for (const a of assignments) if (a.week >= since) assignedSince.set(a.envelopeId, (assignedSince.get(a.envelopeId) || 0) + (Number(a.amount) || 0));

  const lines = [];
  for (const e of envelopes) {
    if (e.archived) continue;
    const held = Number(have.get(e.id)) || 0;
    // An overspent envelope has to be made whole as well as funded.
    const line = { envelopeId: e.id, name: e.name, need: 0, urgent: 0, held: round2(Math.max(0, held)), overspent: round2(Math.max(0, -held)) };
    const due = [];
    for (const b of bills) {
      const amount = Number(b.amount) || 0;
      if (b.envelopeId !== e.id || !b.nextDue || amount <= 0) continue;
      if (b.nextDue < now) due.push({ date: b.nextDue, amount, name: b.name });
      for (const date of occurrences(b.nextDue, b, now, horizon)) if (date >= b.nextDue) due.push({ date, amount, name: b.name });
    }
    if (due.length > 0) {
      due.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      let owed = 0; // everything due up to this point, less what's held
      let soon = 0; // the part due before the next payday
      due.forEach((d, i) => {
        owed += d.amount;
        if (!next || d.date < next.date) soon += d.amount;
        const ask = (owed - held) * (d.date <= now ? 1 : share(d.date));
        if (ask > line.need + 0.004) {
          // Remember which bill set the pace, for explaining the amount.
          Object.assign(line, { need: ask, kind: 'bill', date: d.date, total: round2(owed), billName: d.name, payments: i + 1, paydays: d.date <= now ? 1 : through(d.date).length + 1 });
        }
      });
      line.urgent = Math.min(line.need, Math.max(0, soon - held));
      line.dueSoon = soon > 0; // an overspent envelope is urgent too, but nothing's due
    } else {
      const plan = Number(e.plan) || 0;
      if (plan > 0 && monthlyPay > 0) {
        const ask = Math.min((plan * paidSince) / monthlyPay - (assignedSince.get(e.id) || 0), plan - held);
        if (ask > 0.004) Object.assign(line, { need: ask, kind: 'spending', total: plan });
      }
      const goal = Number(e.goalAmount) || 0;
      if (goal > held && e.goalDate) {
        const ask = (goal - held) * (e.goalDate <= now ? 1 : share(e.goalDate));
        if (ask > line.need + 0.004) Object.assign(line, { need: ask, kind: 'goal', date: e.goalDate, total: goal, paydays: e.goalDate <= now ? 1 : through(e.goalDate).length + 1 });
      }
    }
    line.need = round2(line.need);
    line.urgent = round2(line.urgent);
    if (line.need > 0) lines.push({ ...line, amount: 0 });
  }

  // Hand the money out, most pressing first.
  let remaining = Math.max(0, Number(pool) || 0);
  const give = (line, upTo) => {
    const amount = round2(Math.min(remaining, Math.max(0, upTo - line.amount)));
    line.amount = round2(line.amount + amount);
    remaining = round2(remaining - amount);
  };
  const byDue = (a, b) => ((a.date || '') < (b.date || '') ? -1 : (a.date || '') > (b.date || '') ? 1 : 0);
  const rank = { bill: 1, spending: 0, goal: 2 };
  for (const line of lines.filter((l) => l.urgent > 0).sort(byDue)) give(line, line.urgent);
  lines.sort((a, b) => (b.urgent > 0) - (a.urgent > 0) || (a.urgent > 0 ? byDue(a, b) : rank[a.kind] - rank[b.kind] || byDue(a, b)));
  for (const line of lines) give(line, line.need);
  for (const line of lines) line.short = round2(line.need - line.amount);

  const total = round2(lines.reduce((sum, l) => sum + l.amount, 0));
  return {
    payday: { ...current, amount: round2(current.amount) },
    next: next && { ...next, amount: round2(next.amount) },
    lines,
    total,
    short: round2(lines.reduce((sum, l) => sum + l.short, 0)),
    left: round2(Math.max(0, Number(pool) || 0) - total),
  };
}
