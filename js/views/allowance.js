// Allowance: approve the chores kids have ticked off, see what each is
// owed, and note when it's paid. The sums live in js/allowance.js.

import { h, money, rerender } from '../ui.js';
import { today } from '../money.js';
import { completeTask } from '../tasks.js';
import { earnFor, balances } from '../allowance.js';
import { session } from '../session.js';
import * as db from '../db.js';

const shortDate = (date) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// Tick a to-do off, from any page. A chore that pays also earns.
export function tickTask(task, now = today()) {
  const earn = earnFor(task, now, db.all('earn'), session.role === 'member');
  if (earn) db.put('earn', earn);
  db.put('task', completeTask(task, now));
}

export const pendingEarns = () => db.all('earn').filter((e) => e.status === 'pending');

// One person's allowance, for their own Home page.
export function allowanceCard(who) {
  const mine = balances(db.all('earn'), db.all('payout')).find((b) => b.who === who);
  if (!mine) return null;
  return h(
    'section',
    { class: 'card today-card' },
    h('h2', {}, 'Your allowance'),
    h('div', { class: 'today-big' }, money(mine.owed)),
    h('div', { class: 'muted small' }, mine.pending > 0 ? `${money(mine.pending)} more is waiting for a parent to approve` : 'Earned and not paid out yet')
  );
}

export function renderAllowance() {
  const now = today();
  const earns = db.all('earn');
  const pending = earns.filter((e) => e.status === 'pending').sort((a, b) => a.date.localeCompare(b.date));
  const people = balances(earns, db.all('payout'));
  const decide = (e, status) => { db.put('earn', { ...e, status, decided: now }); rerender(); };
  const history = [
    ...earns.filter((e) => e.status === 'approved').map((e) => ({ date: e.date, who: e.who, text: e.title, amount: e.amount })),
    ...db.all('payout').map((p) => ({ date: p.date, who: p.who, text: 'Paid out', amount: -p.amount })),
  ].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20);
  const paying = db.all('task').filter((t) => !t.done && Number(t.pay) > 0);

  return [
    h(
      'div',
      { class: 'card' },
      h('div', { class: 'list-head' }, h('h2', {}, 'Waiting for approval'), pending.length > 0 && h('span', { class: 'muted' }, String(pending.length))),
      pending.length === 0 && h('p', { class: 'muted' }, 'Nothing to approve.'),
      pending.map((e) =>
        h(
          'div',
          { class: 'tx' },
          h('div', { class: 'tx-line' }, h('span', {}, e.title, h('div', { class: 'muted small' }, `${e.who} · ${shortDate(e.date)}`)), h('strong', {}, money(e.amount))),
          h('div', { class: 'actions' }, h('button', { class: 'primary', 'aria-label': `Approve ${e.title} for ${e.who}`, onclick: () => decide(e, 'approved') }, 'Approve'), h('button', { 'aria-label': `Not done: ${e.title} for ${e.who}`, onclick: () => decide(e, 'rejected') }, 'Not done'))
        )
      )
    ),
    h(
      'div',
      { class: 'card' },
      h('h2', {}, 'Owed'),
      people.length === 0 && h('p', { class: 'muted' }, 'Nobody has earned anything yet.'),
      people.map((p) =>
        h(
          'div',
          { class: 'tx-line allowance-person' },
          h('span', {}, h('strong', {}, p.who), h('div', { class: 'muted small' }, [`earned ${money(p.earned)}`, `paid ${money(p.paid)}`, p.pending > 0 && `${money(p.pending)} waiting`].filter(Boolean).join(' · '))),
          h('span', {}, h('strong', {}, money(p.owed)), p.owed > 0.004 && h('button', { class: 'link', 'aria-label': `Mark ${money(p.owed)} paid to ${p.who}`, onclick: () => { if (confirm(`Mark ${money(p.owed)} as paid to ${p.who}?`)) { db.put('payout', { who: p.who, amount: p.owed, date: now }); rerender(); } } }, 'Mark paid'))
        )
      )
    ),
    h(
      'div',
      { class: 'card' },
      h('h2', {}, 'Chores that pay'),
      paying.length === 0
        ? h('p', { class: 'muted' }, 'None yet. On the To do page, edit a to-do, give it to someone and fill in "Pays".')
        : paying.map((t) => h('div', { class: 'tx-line' }, h('span', {}, t.title, h('span', { class: 'muted small' }, t.who ? ` · ${t.who}` : ' · nobody yet')), h('span', {}, money(t.pay))))
    ),
    history.length > 0 && h('div', { class: 'card' }, h('h2', {}, 'Recent'), history.map((x) => h('div', { class: 'tx-line' }, h('span', {}, x.text, h('span', { class: 'muted small' }, ` · ${x.who} · ${shortDate(x.date)}`)), h('span', { class: x.amount < 0 ? 'muted' : '' }, x.amount < 0 ? `−${money(-x.amount)}` : money(x.amount))))),
    h('p', { class: 'muted small' }, "This keeps count only. It doesn't move money in the budget: when you pay out, record that the way you'd record any spending."),
  ];
}
