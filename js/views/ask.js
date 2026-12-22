// Ask: put a question to the assistant about the family's own numbers.
// "Can we afford new tires this month?" "What did we spend eating out?"
//
// Each question sends a summary of where things stand (built by
// js/assistant.js, which is the complete list of what's shared) to
// supabase/functions/assistant, which asks Claude and returns the answer.
// The assistant only reads; it can't change anything. The conversation is
// kept only while the app is open: nothing is saved.

import { h, rerender } from '../ui.js';
import { today, addDays } from '../money.js';
import { snapshot } from '../assistant.js';
import { budgetPeriod, budgetMode } from './shared.js';
import { eventsBetweenDates, eventTime } from './calendar.js';
import * as db from '../db.js';

const KINDS = ['account', 'envelope', 'assign', 'tx', 'bill', 'paycheck', 'debt', 'task', 'dinner', 'gitem', 'doc'];
const STARTERS = ['Are we on track this month?', 'What bills are due before the next paycheck, and are they covered?', 'Where did we spend more than usual lately?', 'What should we put extra money toward?'];

let messages = []; // [{ role: 'user' | 'assistant', content }]
let waiting = false;
let problem = '';
let draft = '';
let showing = false; // the "what gets sent" preview

function currentSnapshot() {
  const now = today();
  const period = budgetPeriod(now);
  const data = { now, period: { start: period.start, end: period.end, word: budgetMode() } };
  for (const kind of KINDS) data[kind] = db.all(kind);
  data.events = eventsBetweenDates(now, addDays(now, 13)).map((e) => ({ date: e.date, title: e.title, time: eventTime(e), who: e.source.who || e.source.name }));
  return snapshot(data);
}

async function ask(question) {
  const text = question.trim();
  if (!text || waiting) return;
  messages = [...messages, { role: 'user', content: text }];
  draft = '';
  waiting = true;
  problem = '';
  rerender();
  try {
    const result = await db.callFunction('assistant', { action: 'ask', snapshot: currentSnapshot(), messages });
    messages = [...messages, { role: 'assistant', content: result.text }];
  } catch (err) {
    // Take the question back off, so it can be asked again.
    messages = messages.slice(0, -1);
    draft = text;
    problem = navigator.onLine === false ? "You're offline. Asking needs a connection." : /not found|failed to send|404/i.test(err?.message || '') ? "The assistant isn't set up on Supabase yet. See \"Assistant\" in the README." : err?.message || "Couldn't get an answer.";
  }
  waiting = false;
  rerender();
}

export function renderAsk() {
  const form = h(
    'form',
    { class: 'ask-form', onsubmit: (e) => { e.preventDefault(); ask(draft); } },
    h('textarea', { rows: 2, value: draft, placeholder: messages.length ? 'Ask a follow-up' : 'Ask about your money, bills, or the week ahead', 'aria-label': 'Your question', disabled: waiting || !db.configured, data: { key: 'ask-box' }, oninput: (e) => (draft = e.target.value), onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(draft); } } }),
    h('button', { type: 'submit', class: 'primary', disabled: waiting || !db.configured }, waiting ? 'Thinking…' : 'Ask')
  );

  return [
    h(
      'div',
      { class: 'card' },
      h('div', { class: 'list-head' }, h('h2', {}, 'Ask'), messages.length > 0 && !waiting && h('button', { class: 'link', onclick: () => { messages = []; problem = ''; rerender(); } }, 'Start over')),
      !db.configured && h('p', { class: 'muted' }, 'The assistant works once the app is connected to Supabase.'),
      messages.length === 0 && db.configured && h('div', { class: 'chips ask-starters' }, STARTERS.map((q) => h('button', { class: 'chip plain', disabled: waiting, onclick: () => ask(q) }, q))),
      messages.map((m) => h('div', { class: 'ask-turn ' + m.role }, h('div', { class: 'muted small' }, m.role === 'user' ? 'You' : 'Assistant'), h('div', { class: 'ask-text' }, m.content))),
      waiting && h('div', { class: 'ask-turn assistant' }, h('div', { class: 'muted small' }, 'Assistant'), h('div', { class: 'muted' }, 'Looking at your numbers…')),
      problem && h('p', { class: 'warn small' }, problem),
      form
    ),
    h(
      'p',
      { class: 'muted small' },
      'Each question sends a summary of your accounts, budget, bills, the last 60 days of transactions, to-dos, meals, calendar and document names to Anthropic (the makers of Claude) to be answered, and is billed to your Anthropic account: usually a few cents. Files and calendar links are never sent. The assistant can only read; it changes nothing. It can be wrong, so check anything that matters. ',
      h('button', { class: 'link', onclick: () => { showing = !showing; rerender(); } }, showing ? 'Hide what gets sent' : 'See exactly what gets sent')
    ),
    showing && h('pre', { class: 'ask-preview' }, currentSnapshot()),
  ];
}
