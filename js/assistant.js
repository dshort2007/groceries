// What the Ask page tells the assistant: a plain-text summary of where the
// family stands right now. Nothing else is sent, so this file is the whole
// answer to "what does the assistant know about us?".
// No screen code here, so it can be tested (tests/assistant.test.js).

import { addDays, budgetFor, accountBalances, monthlyTargets, debtStatus, occurrences, parts } from './money.js';

const usd = (n) => `$${(Math.round((Number(n) || 0) * 100) / 100).toFixed(2)}`;
const TX_DAYS = 60;
const MAX_TX = 400;

const billRepeat = (b) => {
  if (b.monthDays?.length) return `on day ${b.monthDays.join(' and ')} of each month`;
  if (Number(b.days) > 0) return `every ${b.days} days`;
  return Number(b.every) > 1 ? `every ${b.every} months` : 'every month';
};

// `data` holds the app's records by kind, plus:
//   now      today, 'YYYY-MM-DD'
//   period   { start, end, word } for the budget week or month in view
//   events   calendar events coming up: [{ date, title, time, who }]
export function snapshot(data) {
  const { now, period } = data;
  const list = (kind) => data[kind] || [];
  const envelopes = list('envelope');
  const txs = list('tx');
  const accounts = list('account');
  const bills = list('bill').filter((b) => !b.paused);
  const names = new Map(envelopes.map((e) => [e.id, e.name]));
  const out = [];
  const section = (title, lines) => {
    if (lines.length) out.push(`## ${title}`, ...lines, '');
  };

  out.push(`Today is ${now}. The family budgets by the ${period.word}; this ${period.word} runs ${period.start} to ${period.end}.`, '');

  // Accounts
  const balances = accountBalances(accounts, txs);
  section('Accounts', accounts.map((a) => `- ${a.name} (${a.type === 'credit' ? 'credit card' : a.type || 'bank'}): ${usd(balances.get(a.id))}`));

  // The budget
  const budget = budgetFor({ envelopes, transactions: txs, assignments: list('assign'), accounts }, period.start, period.end);
  const targets = monthlyTargets(envelopes, bills);
  const rows = envelopes
    .filter((e) => !e.archived)
    .map((e) => {
      const row = budget.rows.get(e.id) || {};
      const plan = targets.get(e.id)?.amount || 0;
      const goal = e.goal ? `, goal ${usd(e.goal)}${e.goalDate ? ` by ${e.goalDate}` : ''}` : '';
      return `- ${e.name}${e.group ? ` [${e.group}]` : ''}: holds ${usd(row.available)}, assigned ${usd(row.assigned)} and spent ${usd(row.spent)} this ${period.word}, plan ${usd(plan)} a month${goal}`;
    });
  const later = budget.assignedLater ? ` (plus ${usd(budget.assignedLater)} already assigned to later ${period.word}s)` : '';
  section('Budget envelopes', [`Left to assign: ${usd(budget.leftToAssign)}${later}`, ...rows]);

  // Bills and paydays
  section(
    'Bills',
    bills.map((b) => {
      const from = b.envelopeId && names.has(b.envelopeId) ? `, paid from ${names.get(b.envelopeId)}` : '';
      return `- ${b.name}: ${usd(b.amount)}, next due ${b.nextDue || 'unknown'}, ${billRepeat(b)}${from}${b.autopay ? ', autopay' : ''}`;
    })
  );
  const paydays = [];
  for (const p of list('paycheck')) {
    if (!(Number(p.amount) > 0) || (!p.nextDate && !p.monthDays?.length)) continue;
    for (const date of occurrences(p.nextDate || now, p, now, addDays(now, 45))) {
      if ((p.starts && date < p.starts) || (p.ends && date > p.ends)) continue;
      paydays.push(`- ${date}: ${p.name || 'Paycheck'}, ${usd(p.amount)} take-home`);
    }
  }
  section('Paydays in the next 45 days', paydays.sort());

  // Debts
  const debts = list('debt').map((d) => ({ d, s: debtStatus(d, txs) })).filter(({ s }) => s.balance > 0);
  section('Debts', debts.map(({ d, s }) => `- ${d.name}: owes ${usd(s.balance)}${d.apr ? ` at ${d.apr}%` : ''}${d.minPayment ? `, minimum ${usd(d.minPayment)}` : ''}`));

  // Recent transactions, newest first
  const since = addDays(now, -TX_DAYS);
  const recent = txs
    .filter((t) => t.date >= since)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, MAX_TX);
  const filedUnder = (t) => {
    if (t.splits?.length) return parts(t).map((p) => `${names.get(p.envelopeId) || 'unfiled'} ${usd(p.amount)}`).join(' + ');
    if (t.envelopeId === 'income') return 'income';
    if (t.envelopeId === 'transfer') return 'transfer';
    return names.get(t.envelopeId) || 'unfiled';
  };
  section(`Transactions, last ${TX_DAYS} days (negative is money out)`, recent.map((t) => `- ${t.date} ${t.payee || '(no payee)'} ${usd(t.amount)} [${filedUnder(t)}]${t.pending ? ' pending' : ''}`));

  // The rest of the hub
  const tasks = list('task').filter((t) => !t.done);
  section('To do', tasks.map((t) => `- ${t.title}${t.who ? ` (${t.who})` : ''}${t.due ? `, due ${t.due}` : ''}${t.repeat ? ', repeats' : ''}${t.list ? ` [${t.list}]` : ''}`));
  const meals = list('dinner')
    .filter((m) => m.meal && m.date >= now && m.date <= addDays(now, 13))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  section('Meals planned', meals.map((m) => `- ${m.date} ${m.slot || 'dinner'}: ${m.meal}${m.cook ? ` (${m.cook} cooking)` : ''}`));
  const groceries = list('gitem').filter((g) => !g.got);
  section('Grocery list', groceries.map((g) => `- ${g.qty ? `${g.qty}${g.unit && g.unit !== 'each' ? ` ${g.unit}` : ''} ` : ''}${g.name}`));
  section('Calendar, next two weeks', (data.events || []).map((e) => `- ${e.date} ${e.time}: ${e.title}${e.who ? ` (${e.who})` : ''}`));
  section('Documents on file (names only)', list('doc').map((d) => `- ${d.name}${d.who ? ` (${d.who})` : ''}${d.expires ? `, expires ${d.expires}` : ''}`));

  return out.join('\n').trim();
}
