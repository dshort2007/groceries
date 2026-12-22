// The app's frame: signing in, the tabs, and redrawing the screen.
// Each tab's contents live in js/views/.

import { h, icon, setRenderer } from './ui.js';
import * as db from './db.js';
import { renderOverview } from './views/overview.js';
import { renderBudget } from './views/budget.js';
import { renderTransactions } from './views/transactions.js';
import { renderBills } from './views/bills.js';
import { renderDebts } from './views/debts.js';
import { GROCERY_ID, renderGroceries } from './views/groceries.js';
import { renderMeals } from './views/meals.js';
import { renderTasks } from './views/tasks.js';
import { renderCalendar } from './views/calendar.js';
import { renderDocs } from './views/docs.js';
import { renderAsk } from './views/ask.js';
import { renderPasswords } from './views/passwords.js';
import { renderDisplay, startDisplay } from './views/display.js';
import { calendarForDisplay } from './views/calendar.js';
import { renderAllowance } from './views/allowance.js';
import { renderKidHome } from './views/kid.js';
import { session } from './session.js';
import { renderSideJob, sideJobSettings } from './views/sidejob.js';
import { renderReports, recordSnapshot } from './views/reports.js';
import { renderBackup } from './views/backup.js';
import { renderAlerts } from './views/alerts.js';
import { refreshBank, syncBank, resumeBankLink } from './views/bank.js';

// Every page a parent's login has: [id, name, what draws it, group].
// A page with a group shares one tab on a phone ("Money" or "More") and
// is picked from a row of buttons at the top of the page. On a wide
// screen there's room for all of them in the sidebar.
const ALL_PAGES = [
  ['overview', () => 'Home', renderOverview],
  ['budget', () => 'Budget', renderBudget, 'money'],
  ['tx', () => 'Transactions', renderTransactions, 'money'],
  ['bills', () => 'Bills', renderBills, 'money'],
  ['debts', () => 'Debts', renderDebts, 'money'],
  ['groceries', () => 'Groceries', renderGroceries],
  ['meals', () => 'Meals', renderMeals],
  ['tasks', () => 'To do', renderTasks],
  ['ask', () => 'Ask', renderAsk],
  ['calendar', () => 'Calendar', renderCalendar, 'more'],
  ['allowance', () => 'Allowance', renderAllowance, 'more'],
  ['docs', () => 'Documents', renderDocs, 'more'],
  ['passwords', () => 'Passwords', renderPasswords, 'more'],
  ['reports', () => 'Reports', renderReports, 'more'],
  ['sidejob', () => sideJobSettings().name, renderSideJob, 'more'],
  ['alerts', () => 'Alerts', renderAlerts, 'more'],
  ['backup', () => 'Backup', renderBackup, 'more'],
];
// A kid's login has just these. The database refuses it everything else.
const KID_PAGES = [
  ['overview', () => 'Home', renderKidHome],
  ['tasks', () => 'To do', renderTasks],
  ['calendar', () => 'Calendar', renderCalendar],
];
let PAGES = ALL_PAGES;
const GROUPS = { money: 'Money', more: 'More' };
const page = (id) => PAGES.find((p) => p[0] === id) || PAGES[0];
// The page each group last showed, so its tab goes back to it.
const lastIn = { money: 'budget', more: 'calendar' };

const main = document.getElementById('main');
const nav = document.querySelector('nav');
const statusEl = document.getElementById('save-note');
const signOutButton = document.getElementById('sign-out');
let view = 'budget';
let open = false; // true once the tabs are showing
// The kitchen display: the whole app is one board, with no tabs. A
// display-only login always gets it; a family login can ask for it by
// adding ?display to the address.
let display = /[?&]display\b/.test(location.search);

const isTyping = () => ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName);

function render() {
  if (!open) return;
  if (!display) drawNav();
  main.dataset.view = view; // lets the styles lay out each page to suit
  // Put the cursor back in the box it was in before the redraw.
  const key = document.activeElement?.dataset?.key;
  let content;
  try {
    content = (display ? renderDisplay() : [groupTabs(), ...page(view)[2]()]).filter(Boolean);
  } catch (err) {
    // A bug in one tab should say so, not leave the old tab on screen.
    console.error(err);
    content = [h('div', { class: 'card' }, h('h2', {}, "This page couldn't be shown"), h('p', { class: 'warn' }, String(err?.message || err)), h('p', { class: 'muted small' }, 'Your data is safe. Send this message to whoever looks after the app.'))];
  }
  main.replaceChildren(...content);
  // Put the cursor back where it was, but only in boxes you type in. On a
  // phone, focusing a dropdown again makes its picker pop back open.
  const again = key && main.querySelector(`[data-key="${CSS.escape(key)}"]`);
  if (again && again.tagName !== 'SELECT') again.focus();
}

// On a phone, the row of buttons that picks a page within Money or More.
function groupTabs() {
  const group = page(view)[3];
  if (!group) return null;
  return h(
    'div',
    { class: 'subtabs sections' },
    PAGES.filter((p) => p[3] === group).map(([id, label]) => h('button', { class: id === view ? 'on' : null, onclick: () => goTo(id) }, label()))
  );
}

function goTo(next) {
  view = page(next)[0];
  const group = page(view)[3];
  if (group) lastIn[group] = view;
  render();
  window.scrollTo(0, 0);
  document.getElementById('scroll').scrollTop = 0; // on a phone the page scrolls inside this
}

// The navigation. On a phone it's seven tabs along the bottom, with the
// money pages sharing one tab and the occasional ones under More. On a
// wide screen (an iPad on its side, a computer) it's a sidebar with every
// page listed. Both sets are drawn; styles.css decides which one shows.
function drawNav() {
  const button = (cls, id, label, current) =>
    h('button', { class: cls, data: { view: id }, 'aria-current': current ? 'page' : 'false', onclick: () => goTo(GROUPS[id] ? lastIn[id] : id) }, icon(id), h('span', {}, label));
  const group = page(view)[3];
  const buttons = [];
  const seen = new Set();
  for (const [id, label, , g] of PAGES) {
    if (g && !seen.has(g)) {
      seen.add(g);
      buttons.push(button('narrow-only', g, GROUPS[g], group === g));
    }
    buttons.push(button(g ? 'wide-only' : null, id, label(), id === view));
  }
  nav.replaceChildren(...buttons);
}
drawNav();
setRenderer(render, goTo);

// When another device changes something, redraw, but never while someone
// is in the middle of typing.
function onRemoteChange() {
  if (isTyping()) return setTimeout(onRemoteChange, 2000);
  render();
}
db.listen(onRemoteChange, (text) => (statusEl.textContent = text));

function showMessage(title, text, action) {
  document.body.classList.add('signed-out');
  main.replaceChildren(h('div', { class: 'card sign-in' }, h('h2', {}, title), h('p', { class: 'warn' }, text), action));
}

function renderSignIn() {
  const email = h('input', { type: 'email', autocomplete: 'username', required: true });
  const password = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const error = h('p', { class: 'warn' });
  const button = h('button', { type: 'submit', class: 'primary' }, 'Sign in');
  document.body.classList.add('signed-out');
  main.replaceChildren(
    h(
      'form',
      {
        class: 'card sign-in',
        onsubmit: async (e) => {
          e.preventDefault();
          button.disabled = true;
          error.textContent = '';
          try {
            await db.signIn(email.value.trim(), password.value);
            await openApp();
          } catch (err) {
            button.disabled = false;
            error.textContent = err?.message || 'Sign-in failed.';
          }
        },
      },
      h('h2', {}, 'Sign in'),
      h('label', { class: 'field' }, h('span', {}, 'Email'), email),
      h('label', { class: 'field' }, h('span', {}, 'Password'), password),
      button,
      error
    )
  );
}

async function openApp() {
  signOutButton.hidden = false;
  try {
    if (!(await db.isMember())) {
      // Not family, but it may be the kitchen display's own login.
      const limited = await db.viewer();
      if (limited) {
        calendarForDisplay();
        await db.sync();
        return limited.name ? showKid(limited.name) : showDisplay();
      }
      return showMessage('Not set up yet', "This login isn't on the family list. Add its email in supabase/setup-finance.sql and run that in Supabase.");
    }
  } catch (err) {
    // Offline is fine if this device already has the data; a database
    // error (like the tables not existing yet) is not.
    if (err?.code) return showMessage("Couldn't load", err.message, h('button', { class: 'primary', onclick: openApp }, 'Try again'));
  }
  await db.sync();
  if (display) return showDisplay();
  if (!db.get(GROCERY_ID) && db.all('gstore').length === 0) {
    // Carry over the list from the first version of the app, once.
    const old = await db.oldGroceryList().catch(() => null);
    if (old) db.put('groceries', { ...old, id: GROCERY_ID });
  }
  document.body.classList.remove('signed-out');
  open = true;
  // Start on the overview, unless there's nothing set up to summarise yet.
  view = db.all('envelope').length > 0 ? 'overview' : 'budget';
  if (/[?&]oauth_state_id=/.test(location.search)) view = 'tx'; // back from the bank's sign-in
  render();
  // Bank connections: finish one in progress, then fetch anything new.
  resumeBankLink();
  refreshBank().then(() => syncBank(false));
  // Note this month's net worth, now and once the bank has been checked.
  recordSnapshot();
  setTimeout(recordSnapshot, 20000);
}

// A kid's login: a short list of pages, and nothing about money.
function showKid(name) {
  session.role = 'kid';
  calendarForDisplay(); // the calendar by its labels; connecting calendars is for parents
  session.name = name;
  PAGES = KID_PAGES;
  open = true;
  view = 'overview';
  document.body.classList.remove('signed-out');
  document.body.classList.add('kid');
  render();
}

function showDisplay() {
  session.role = 'display';
  display = true;
  open = true;
  document.body.classList.remove('signed-out');
  document.body.classList.add('display');
  startDisplay();
  render();
}

async function start() {
  if (db.configured && !db.ready) {
    return main.replaceChildren(h('p', { class: 'empty' }, "The app didn't load completely. Check your connection and reload the page."));
  }
  const user = await db.start();
  if (!db.configured) {
    if (display) return showDisplay();
    const kid = new URLSearchParams(location.search).get('kid');
    if (kid) return showKid(kid);
    open = true;
    view = db.all('envelope').length > 0 ? 'overview' : 'budget';
    recordSnapshot();
    return render();
  }
  if (!user) return renderSignIn();
  await openApp();
}

signOutButton.addEventListener('click', async () => {
  await db.sync();
  if (db.hasUnsaved() && !confirm("Your latest changes haven't uploaded yet. Sign out and lose them?")) return;
  await db.signOut();
  location.reload();
});

const check = () => { if (open && !document.hidden) db.sync(); };
setInterval(check, 15000);
window.addEventListener('focus', check);
// Leaving the page (or locking the phone): upload right away.
document.addEventListener('visibilitychange', () => (document.hidden ? open && db.sync() : check()));

// Tapping anywhere on a date box opens the calendar, not just the small
// icon at its edge.
document.addEventListener('click', (e) => {
  if (e.target instanceof HTMLInputElement && e.target.type === 'date' && !e.target.disabled) {
    try {
      e.target.showPicker();
    } catch {
      // Older browsers: the box still works by typing.
    }
  }
});

start();
