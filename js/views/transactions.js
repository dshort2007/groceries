// Accounts and the money moving through them: add by hand, import a bank
// file, file into envelopes, split across envelopes.

import { h, money, num, numberField, rerender } from '../ui.js';
import { today, readBankCsv, payeeKey, accountBalances, pickEnvelope, rememberChoice } from '../money.js';
import { envelopeSelect, accountSelect, accounts, envelopeName } from './shared.js';
import { renderBank } from './bank.js';
import { renderBillSuggestions } from './bills.js';
import * as db from '../db.js';

let limit = 100;
let editingAccount = null;
let draft = null; // the transaction being edited, with unsaved changes
let pending = null; // a bank file that's been read but not imported yet
let importAccount = '';
let addOpen = false; // the add form stays open while you enter several
let search = '';
let filterAccount = '';
let filterEnvelope = '';
const openTransfers = new Set(); // days whose transfers between accounts are showing
const openDays = new Map(); // date -> true/false, for days opened or closed by hand

const TYPES = [['checking', 'Checking'], ['savings', 'Savings'], ['credit', 'Credit card'], ['cash', 'Cash']];
const rules = () => new Map(db.all('rule').map((r) => [r.key, r]));

// Each person can name their own pocket-money envelope. It's stored under
// their login, so "Mine" means something different on each person's phone.
const LOCAL_PERSON = '00000000-0000-4000-8000-000000000004';
const me = () => {
  const id = db.userId() || LOCAL_PERSON;
  return { ...db.get(id), id };
};
const myEnvelope = () => {
  const envelope = db.get(me().envelopeId);
  return envelope && !envelope.archived ? envelope : null;
};

// Remember which envelope this payee goes in, for next time.
// Remember where a payee was filed, and for how much: the amount is what
// tells AT&T's phone bill from its internet bill next time.
function learn(payee, envelopeId, amount) {
  const key = payeeKey(payee);
  if (!key || !envelopeId || envelopeId === 'split') return;
  db.put('rule', rememberChoice(rules().get(key), key, envelopeId, amount));
}

// Where a payee's transaction of this size would be filed, and the
// envelopes it has been filed under before.
const guess = (payee, amount) => pickEnvelope(rules().get(payeeKey(payee)), amount);

// Rules saved before amounts were kept only know the last envelope used.
// Fill them in, once, from the transactions already filed.
let backfilled = false;
function backfillRules() {
  if (backfilled) return;
  backfilled = true;
  const history = new Map();
  const filed = db.all('tx').filter((t) => t.envelopeId && !t.splits).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.created ?? 0) - (b.created ?? 0)));
  for (const t of filed) {
    const key = payeeKey(t.payee);
    if (key) history.set(key, [...(history.get(key) || []), t]);
  }
  const known = rules();
  for (const [key, list] of history) {
    let rule = known.get(key);
    if (rule?.choices?.length) continue;
    for (const t of list.slice(-12)) rule = rememberChoice(rule, key, t.envelopeId, t.amount);
    db.put('rule', rule);
  }
}

// ---------- Accounts ----------

function renderAccount(a, balance, used) {
  const credit = a.type === 'credit';
  if (editingAccount !== a.id) {
    return h(
      'div',
      { class: 'tx-line account' },
      h('span', {}, a.name, h('span', { class: 'muted small' }, ` · ${TYPES.find(([t]) => t === a.type)?.[1] || 'Account'}`)),
      h('span', {}, h('strong', { class: balance < -0.004 ? 'neg' : null }, money(balance)), h('button', { class: 'link', onclick: () => { editingAccount = a.id; rerender(); } }, 'Edit'))
    );
  }

  const update = (changes) => { db.put('account', { ...a, ...changes }); rerender(); };
  const bank = h('input', { type: 'number', step: 'any', inputMode: 'decimal', placeholder: credit ? 'Owed, per the bank' : 'Balance, per the bank' });
  return h(
    'div',
    { class: 'tx editing' },
    h(
      'div',
      { class: 'fields wrap' },
      h('label', { class: 'field' }, h('span', {}, 'Name'), h('input', { type: 'text', value: a.name, onchange: (e) => update({ name: e.target.value.trim() || a.name }) })),
      h('label', { class: 'field' }, h('span', {}, 'Type'), h('select', { onchange: (e) => update({ type: e.target.value, startBalance: 0 }) }, TYPES.map(([v, label]) => h('option', { value: v, selected: v === a.type }, label)))),
      numberField(credit ? 'Owed when you started' : 'Balance when you started', credit ? -a.startBalance || '' : a.startBalance || '', (v) => update({ startBalance: credit ? -Math.abs(v ?? 0) : v ?? 0 }))
    ),
    h('p', { class: 'muted small' }, `The app says ${money(balance)}. If the bank says something different, enter the bank's number and the app adds one correcting transaction for the difference.`),
    h(
      'div',
      { class: 'fields wrap' },
      bank,
      h(
        'button',
        {
          onclick: () => {
            const said = num(bank.value);
            if (said === null) return;
            const diff = Math.round(((credit ? -Math.abs(said) : said) - balance) * 100) / 100;
            if (diff === 0) return alert('It already matches.');
            db.put('tx', { date: today(), payee: 'Balance correction', amount: diff, envelopeId: 'income', accountId: a.id, created: Date.now() });
            rerender();
          },
        },
        'Match the bank'
      )
    ),
    h(
      'div',
      { class: 'button-row' },
      h('button', { class: 'primary', onclick: () => { editingAccount = null; rerender(); } }, 'Done'),
      h(
        'button',
        {
          class: 'danger',
          onclick: () => {
            if (used) return alert(`${a.name} has transactions in it, so it can't be removed.`);
            editingAccount = null;
            db.remove(a.id);
            rerender();
          },
        },
        'Remove'
      )
    )
  );
}

function renderAccounts(all) {
  const list = accounts();
  const balances = accountBalances(list, all);
  const used = new Set(all.map((t) => t.accountId));
  const cash = list.filter((a) => a.type !== 'credit').reduce((sum, a) => sum + balances.get(a.id), 0);

  const name = h('input', { type: 'text', placeholder: 'Add an account, e.g. Chime checking', required: true });
  const type = h('select', { 'aria-label': 'Type' }, TYPES.map(([v, label]) => h('option', { value: v }, label)));
  const start = h('input', { type: 'number', step: 'any', inputMode: 'decimal', placeholder: 'Balance now (owed, for a card)' });

  return h(
    'details',
    { class: 'card', open: list.length === 0 || editingAccount !== null || undefined },
    h('summary', {}, h('span', {}, 'Accounts'), list.length > 0 && h('span', { class: 'muted' }, ` ${money(cash)} in the bank`)),
    list.map((a) => renderAccount(a, balances.get(a.id), used.has(a.id))),
    h(
      'form',
      {
        class: 'account-form',
        onsubmit: (e) => {
          e.preventDefault();
          if (!name.value.trim()) return;
          const amount = num(start.value) ?? 0;
          db.put('account', {
            name: name.value.trim(),
            type: type.value,
            startBalance: type.value === 'credit' ? -Math.abs(amount) : amount,
            startDate: today(),
            sort: Date.now(),
          });
          rerender();
        },
      },
      name,
      type,
      start,
      h('button', { type: 'submit', class: 'primary' }, 'Add')
    ),
    h('p', { class: 'muted small' }, "Money already in an account when you add it shows up in Left to assign on the Budget tab, ready to go into envelopes. If you've already added that money as income, enter 0 here.")
  );
}

// ---------- Adding ----------

function renderAddForm() {
  const date = h('input', { type: 'date', value: today(), required: true, 'aria-label': 'Date' });
  const payee = h('input', { type: 'text', placeholder: 'Where or who', required: true });
  const amount = h('input', { type: 'number', step: 'any', min: '0', inputMode: 'decimal', placeholder: 'Amount', required: true });
  let envelopeId = '';
  let from = '';
  let to = '';
  const envelope = envelopeSelect('', (v) => (envelopeId = v));
  const toAccount = accountSelect('', (v) => (to = v), { blank: 'To which account?', label: 'To account' });
  toAccount.hidden = true;
  const direction = h(
    'select',
    {
      'aria-label': 'Spent, received or moved',
      onchange: (e) => {
        // Moving money between accounts needs a second account, not an
        // envelope or a payee.
        const moving = e.target.value === 'move';
        toAccount.hidden = !moving;
        envelope.hidden = payee.hidden = moving;
        payee.required = !moving;
      },
    },
    h('option', { value: 'out' }, 'Spent'),
    h('option', { value: 'in' }, 'Received'),
    accounts().length > 1 && h('option', { value: 'move' }, 'Moved between accounts')
  );

  return h(
    'form',
    {
      class: 'card tx-form',
      onsubmit: (ev) => {
        ev.preventDefault();
        const value = num(amount.value);
        if (!(value > 0)) return;
        const base = { date: date.value, created: Date.now() };
        if (direction.value === 'move') {
          if (!from || !to || from === to) return alert('Choose the account the money left and the one it went to.');
          db.put('tx', { ...base, payee: `Transfer to ${db.get(to).name}`, amount: -value, envelopeId: 'transfer', accountId: from });
          db.put('tx', { ...base, payee: `Transfer from ${db.get(from).name}`, amount: value, envelopeId: 'transfer', accountId: to });
        } else {
          const name = payee.value.trim();
          db.put('tx', {
            ...base,
            payee: name,
            amount: direction.value === 'out' ? -value : value,
            envelopeId: envelopeId || guess(name, value).envelopeId,
            accountId: from,
          });
          learn(name, envelopeId, value);
        }
        rerender();
      },
    },
    h('div', { class: 'list-head' }, h('h2', {}, 'Add a transaction'), h('button', { type: 'button', class: 'link', onclick: () => { addOpen = false; rerender(); } }, 'Close')),
    h('div', { class: 'fields wrap' }, date, direction, amount),
    payee,
    h('div', { class: 'fields wrap' }, envelope, accountSelect('', (v) => (from = v), { blank: 'Which account?' }), toAccount),
    h('button', { type: 'submit', class: 'primary' }, 'Add')
  );
}

function renderImport() {
  const picker = h('input', {
    type: 'file',
    accept: '.csv,text/csv',
    onchange: async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      pending = { ...readBankCsv(await file.text()), name: file.name, flip: false };
      rerender();
    },
  });

  let preview = null;
  if (pending?.error) preview = h('div', {}, h('p', { class: 'warn' }, pending.error), h('button', { onclick: () => { pending = null; rerender(); } }, 'Try another file'));
  else if (pending) {
    const have = new Set(db.all('tx').map((t) => t.importKey).filter(Boolean));
    const fresh = pending.rows.filter((r) => !have.has(r.importKey));
    const sign = pending.flip ? -1 : 1;
    preview = h(
      'div',
      { class: 'preview' },
      h('p', {}, `${pending.name}: ${fresh.length} new, ${pending.rows.length - fresh.length} already imported.`),
      h(
        'ul',
        { class: 'tx-preview' },
        fresh.slice(0, 4).map((r) =>
          h('li', {}, h('span', {}, `${r.date} · ${r.payee}`), h('span', { class: r.amount * sign < 0 ? null : 'pos' }, money(r.amount * sign)))
        )
      ),
      h('p', { class: 'muted small' }, 'Check the examples: money you spent should show with a minus sign.'),
      h(
        'label',
        { class: 'check' },
        h('input', { type: 'checkbox', checked: pending.flip, onchange: (e) => { pending.flip = e.target.checked; rerender(); } }),
        "They're backwards, flip them"
      ),
      h(
        'div',
        { class: 'button-row' },
        h(
          'button',
          {
            class: 'primary',
            disabled: fresh.length === 0,
            onclick: () => {
              let created = Date.now();
              for (const r of fresh) {
                db.put('tx', {
                  date: r.date,
                  payee: r.payee,
                  amount: r.amount * sign,
                  envelopeId: guess(r.payee, r.amount).envelopeId,
                  accountId: importAccount,
                  importKey: r.importKey,
                  created: created++,
                });
              }
              pending = null;
              rerender();
            },
          },
          `Import ${fresh.length}`
        ),
        h('button', { onclick: () => { pending = null; rerender(); } }, 'Cancel')
      )
    );
  }

  return h(
    'details',
    { class: 'card', open: !!pending || undefined },
    h('summary', {}, 'Import a bank file (CSV)'),
    h('p', { class: 'muted small' }, 'Download transactions from your bank or card as a CSV file and choose it here. Rows you already imported are skipped, so overlapping date ranges are fine.'),
    !pending && accountSelect(importAccount, (v) => (importAccount = v), { blank: 'Which account is this file from?' }),
    !pending && picker,
    preview
  );
}

// ---------- The list ----------

function renderEditor(t) {
  const set = (field) => (e) => (draft[field] = e.target.value);
  const left = h('strong', {});
  const showLeft = () => {
    const total = Math.abs(num(draft.amount) ?? 0);
    const used = draft.splits.reduce((sum, p) => sum + (num(p.amount) ?? 0), 0);
    const rest = Math.round((total - used) * 100) / 100;
    left.textContent = rest === 0 ? 'Fully split.' : `${money(rest)} left to split.`;
    left.className = rest === 0 ? 'pos' : 'neg';
  };

  let splitter = null;
  if (draft.splits) {
    splitter = h(
      'div',
      { class: 'splits' },
      draft.splits.map((p, i) =>
        h(
          'div',
          { class: 'split' },
          envelopeSelect(p.envelopeId, (v) => (p.envelopeId = v), { special: false }),
          h('input', { type: 'number', step: 'any', min: '0', inputMode: 'decimal', placeholder: 'Amount', value: p.amount, 'aria-label': 'Amount for this envelope', oninput: (e) => { p.amount = e.target.value; showLeft(); } }),
          h('button', { 'aria-label': 'Remove this row', onclick: () => { draft.splits.splice(i, 1); rerender(); } }, '×')
        )
      ),
      h('div', { class: 'tx-line' }, left, h('button', { class: 'link', onclick: () => { draft.splits.push({ envelopeId: '', amount: '' }); rerender(); } }, 'Add a row'))
    );
    showLeft();
  }

  const save = () => {
    const amount = num(draft.amount) ?? t.amount;
    const next = { ...t, date: draft.date || t.date, payee: draft.payee.trim(), amount, accountId: draft.accountId };
    if (draft.splits) {
      const rows = draft.splits.filter((p) => num(p.amount) > 0);
      const used = rows.reduce((sum, p) => sum + num(p.amount), 0);
      if (Math.abs(used - Math.abs(amount)) > 0.004) {
        return alert(`The rows add up to ${money(used)}, but the transaction is ${money(Math.abs(amount))}.`);
      }
      const sign = amount < 0 ? -1 : 1;
      if (rows.length > 1) {
        next.envelopeId = 'split';
        next.splits = rows.map((p) => ({ envelopeId: p.envelopeId, amount: sign * num(p.amount) }));
      } else {
        next.envelopeId = rows[0]?.envelopeId || '';
        delete next.splits;
      }
    } else {
      // Not split: the envelope chosen in the editor. A new choice is
      // remembered for this payee, as it is when filing from the list.
      next.envelopeId = draft.envelopeId || '';
      delete next.splits;
      if (next.envelopeId && next.envelopeId !== t.envelopeId) learn(next.payee, next.envelopeId, amount);
    }
    draft = null;
    db.put('tx', next);
    rerender();
  };

  return h(
    'div',
    { class: 'tx editing' },
    h(
      'div',
      { class: 'fields wrap' },
      h('input', { type: 'date', value: draft.date, 'aria-label': 'Date', oninput: set('date') }),
      h('input', { type: 'number', step: 'any', inputMode: 'decimal', value: draft.amount, 'aria-label': 'Amount (minus for money spent)', oninput: (e) => { draft.amount = e.target.value; if (draft.splits) showLeft(); } })
    ),
    h('input', { type: 'text', value: draft.payee, 'aria-label': 'Where or who', oninput: set('payee') }),
    !draft.splits && envelopeSelect(draft.envelopeId, (v) => (draft.envelopeId = v), { label: 'Envelope' }),
    accountSelect(draft.accountId, (v) => (draft.accountId = v)),
    h('p', { class: 'muted small' }, 'Use a minus sign for money spent.'),
    splitter,
    h(
      'div',
      { class: 'button-row' },
      h('button', { class: 'primary', onclick: save }, 'Save'),
      draft.splits
        ? h('button', { onclick: () => { draft.envelopeId = draft.splits[0]?.envelopeId || ''; draft.splits = null; rerender(); } }, "Don't split")
        : h(
            'button',
            {
              onclick: () => {
                const real = draft.envelopeId && !['income', 'transfer'].includes(draft.envelopeId) ? draft.envelopeId : '';
                draft.splits = [{ envelopeId: real, amount: '' }, { envelopeId: '', amount: '' }];
                rerender();
              },
            },
            'Split across envelopes'
          ),
      h('button', { onclick: () => { draft = null; rerender(); } }, 'Cancel'),
      h('button', { class: 'danger', onclick: () => { draft = null; db.remove(t.id); rerender(); } }, 'Delete')
    )
  );
}

function renderRow(t, mine, showDate) {
  if (draft?.id === t.id) return renderEditor(t);
  const account = db.get(t.accountId)?.name || t.account;
  const edit = () => {
    draft = {
      id: t.id,
      date: t.date,
      payee: t.payee || '',
      amount: t.amount,
      accountId: t.accountId || '',
      envelopeId: t.splits ? '' : t.envelopeId || '',
      splits: t.splits ? t.splits.map((p) => ({ envelopeId: p.envelopeId, amount: Math.abs(p.amount) })) : null,
    };
    rerender();
  };

  // Once it's filed, a transaction is two short lines; tap it to change
  // anything. Only the ones still needing an envelope get the dropdown.
  if (!needsEnvelope(t)) {
    return h(
      'button',
      { class: 'tx filed', title: 'Edit', onclick: edit },
      h(
        'span',
        { class: 'tx-line' },
        h('span', {}, t.payee || '(no name)', t.pending && h('span', { class: 'badge', title: "The bank hasn't finalised this yet, so the amount may still change." }, 'Pending')),
        h('strong', { class: t.amount > 0 ? 'pos' : null }, money(t.amount))
      ),
      h('span', { class: 'muted small' }, [t.splits ? 'Split: ' + t.splits.map((p) => `${envelopeName(p.envelopeId)} ${money(Math.abs(p.amount))}`).join(', ') : envelopeName(t.envelopeId), account].filter(Boolean).join(' · '))
    );
  }

  const usual = t.splits ? [] : guess(t.payee, t.amount).options.map((id) => ({ id, name: envelopeName(id) })).filter((e) => e.id === 'income' || e.id === 'transfer' || db.get(e.id)).slice(0, 3);
  return h(
    'div',
    { class: 'tx' },
    h(
      'div',
      { class: 'tx-line' },
      h('span', {}, t.payee || '(no name)', t.pending && h('span', { class: 'badge', title: "The bank hasn't finalised this yet, so the amount may still change." }, 'Pending'), h('span', { class: 'muted small tx-account' }, [showDate && dayLabel(t.date), account].filter(Boolean).join(' · '))),
      h('strong', { class: t.amount > 0 ? 'pos' : null }, money(t.amount))
    ),
    h(
      'div',
      { class: 'tx-line' },
      t.splits
        ? h('span', { class: 'small' }, 'Split: ', t.splits.map((p) => `${envelopeName(p.envelopeId)} ${money(Math.abs(p.amount))}`).join(' · '))
        : envelopeSelect(t.envelopeId, (v) => { learn(t.payee, v, t.amount); db.put('tx', { ...t, envelopeId: v }); rerender(); }, { key: `env-${t.id}` }),
      // One tap for personal spending. It deliberately doesn't "learn" the
      // payee: buying something for yourself at Target shouldn't send every
      // future Target trip to pocket money.
      mine && !t.envelopeId && !t.splits && t.amount < 0 &&
        h('button', { title: `File under ${mine.name}`, onclick: () => { db.put('tx', { ...t, envelopeId: mine.id }); rerender(); } }, 'Mine'),
      h('button', { class: 'link', onclick: edit }, 'Edit')
    ),
    // Where this payee has gone before, as one-tap choices.
    usual.length > 0 &&
      h(
        'div',
        { class: 'chips usual' },
        usual.map((e) => h('button', { class: 'chip plain', onclick: () => { learn(t.payee, e.id, t.amount); db.put('tx', { ...t, envelopeId: e.id }); rerender(); } }, e.name))
      )
  );
}

const dayLabel = (date) => {
  const now = today();
  if (date === now) return 'Today';
  const d = new Date(date + 'T00:00:00Z');
  if (Math.round((Date.parse(now) - d) / 86400000) === 1) return 'Yesterday';
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: date.slice(0, 4) === now.slice(0, 4) ? undefined : 'numeric', timeZone: 'UTC' });
};

const needsEnvelope = (t) => (t.splits ? t.splits.some((p) => !p.envelopeId) : !t.envelopeId);

// Does a transaction match what's typed in the search box and the filters?
function matches(t) {
  if (filterAccount && t.accountId !== filterAccount) return false;
  if (filterEnvelope) {
    const ids = t.splits ? t.splits.map((p) => p.envelopeId) : [t.envelopeId];
    if (!ids.includes(filterEnvelope)) return false;
  }
  const words = search.trim().toLowerCase();
  if (!words) return true;
  return (t.payee || '').toLowerCase().includes(words) || Math.abs(t.amount).toFixed(2).includes(words);
}

export function renderTransactions() {
  const all = db.all('tx').sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.created ?? 0) - (a.created ?? 0)));
  const unfiled = all.filter(needsEnvelope);
  setTimeout(backfillRules, 0);
  const mine = myEnvelope();
  const accountList = accounts();
  const balances = accountBalances(accountList, all);
  const cash = accountList.filter((a) => a.type !== 'credit').reduce((sum, a) => sum + balances.get(a.id), 0);
  const owed = -accountList.filter((a) => a.type === 'credit').reduce((sum, a) => sum + balances.get(a.id), 0);

  // ---- Summary ----
  const summary = h(
    'div',
    { class: 'card left ' + (unfiled.length ? 'todo' : 'done') },
    h('div', { class: 'muted small' }, 'In the bank'),
    h('div', { class: 'big' }, money(cash)),
    h(
      'p',
      { class: 'small' },
      accountList.length === 0 ? 'Add your accounts below to track balances.' : [owed > 0.004 && `${money(owed)} owed on cards. `, unfiled.length ? `${unfiled.length} transaction${unfiled.length === 1 ? ' needs' : 's need'} an envelope.` : 'Everything is filed.'].filter(Boolean).join('')
    ),
    !addOpen && h('div', { class: 'button-row' }, h('button', { class: 'primary', onclick: () => { addOpen = true; rerender(); } }, 'Add a transaction'))
  );

  // ---- The list: redrawn on its own while you type in the search box ----
  const body = h('div', {});
  const count = h('span', { class: 'muted small' });
  const drawList = () => {
    const shown = all.filter(matches);
    const filtering = filterAccount || filterEnvelope || search.trim();
    const out = -shown.filter((t) => t.amount < 0 && t.envelopeId !== 'transfer').reduce((sum, t) => sum + t.amount, 0);
    count.textContent = filtering ? `${shown.length} found${out > 0 ? ` · ${money(out)} spent` : ''}` : '';
    const rows = [];
    // Money moved between your own accounts (round-ups and the like) is
    // tucked into one line per day, unless you're searching or filtering.
    const isTransfer = (t) => t.envelopeId === 'transfer' && !t.splits && draft?.id !== t.id;
    const page = shown.slice(0, limit);
    if (filtering) {
      // Searching or filtering: one plain list, every row showing.
      let lastDate = null;
      for (const t of page) {
        if (t.date !== lastDate) rows.push(h('div', { class: 'date-head' }, dayLabel(t.date)));
        lastDate = t.date;
        rows.push(renderRow(t, mine));
      }
    } else {
      // Everything still waiting for an envelope, whatever day it's from.
      const waiting = page.filter(needsEnvelope);
      if (waiting.length) {
        rows.push(
          h(
            'section',
            { class: 'needs' },
            h('div', { class: 'date-head' }, `Need${waiting.length === 1 ? 's' : ''} an envelope `, h('span', { class: 'count' }, `(${waiting.length})`)),
            h(
              'label',
              { class: 'field inline mine-pick' },
              h('span', {}, 'My personal spending goes in'),
              envelopeSelect(mine?.id || '', (v) => { db.put('person', { ...me(), envelopeId: v }); rerender(); }, { special: false, blank: 'Not set' })
            ),
            !mine && h('p', { class: 'muted small' }, 'Choose your own pocket-money envelope here and each purchase below gets a one-tap "Mine" button. Each person sets their own.'),
            waiting.map((t) => renderRow(t, mine, true))
          )
        );
      }
      // Then one group per day. The newest opens by itself; the rest open
      // and close with a tap, and stay how you left them.
      const days = new Map();
      for (const t of page) if (!needsEnvelope(t)) days.set(t.date, [...(days.get(t.date) || []), t]);
      let first = true;
      for (const [date, list] of days) {
        const open = openDays.has(date) ? openDays.get(date) : first || list.some((t) => t.id === draft?.id);
        first = false;
        const transfers = list.filter(isTransfer);
        const spent = -list.filter((t) => t.amount < 0 && t.envelopeId !== 'transfer').reduce((sum, t) => sum + t.amount, 0);
        const showTransfers = openTransfers.has(date);
        rows.push(
          h(
            'details',
            { class: 'day', open, ontoggle: (e) => openDays.set(date, e.target.open) },
            h('summary', {}, h('span', { class: 'day-name' }, dayLabel(date)), h('span', { class: 'count' }, `(${list.length})`), h('span', { class: 'muted small' }, spent > 0 ? `${money(spent)} spent` : '')),
            list.filter((t) => showTransfers || !isTransfer(t)).map((t) => renderRow(t, mine)),
            transfers.length > 0 &&
              h('button', { class: 'tx transfers link', onclick: () => { showTransfers ? openTransfers.delete(date) : openTransfers.add(date); openDays.set(date, true); rerender(); } }, showTransfers ? 'Hide transfers between your accounts' : `${transfers.length} transfer${transfers.length === 1 ? '' : 's'} between your accounts`)
          )
        );
      }
    }
    body.replaceChildren(
      ...rows,
      ...(shown.length === 0 ? [h('p', { class: 'empty' }, all.length === 0 ? 'Nothing here yet.' : 'Nothing matches.')] : []),
      ...(shown.length > limit ? [h('div', { class: 'button-row' }, h('button', { onclick: () => { limit += 100; rerender(); } }, 'Show more'))] : [])
    );
  };
  drawList();

  const list = h(
    'div',
    { class: 'card' },
    h('div', { class: 'list-head' }, h('h2', {}, 'Transactions'), count),
    all.length > 0 &&
      h(
        'div',
        { class: 'filters' },
        h('input', { type: 'search', placeholder: 'Search by name or amount', value: search, 'aria-label': 'Search transactions', oninput: (e) => { search = e.target.value; drawList(); } }),
        h(
          'div',
          { class: 'fields wrap' },
          accountSelect(filterAccount, (v) => { filterAccount = v; rerender(); }, { blank: 'All accounts', label: 'Show account' }),
          envelopeSelect(filterEnvelope, (v) => { filterEnvelope = v; rerender(); }, { blank: 'All envelopes', label: 'Show envelope' })
        ),
        h(
          'div',
          { class: 'chips' },
          (filterAccount || filterEnvelope || search) && h('button', { class: 'link', onclick: () => { filterAccount = filterEnvelope = search = ''; rerender(); } }, 'Clear filters')
        )
      ),
    body
  );

  // A new charge that looks like a bill is offered right here, where it turns up.
  return [summary, addOpen && renderAddForm(), renderBillSuggestions(), list, renderAccounts(all), renderBank(), renderImport()];
}
