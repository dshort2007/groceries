// The family calendar: everyone's calendars on one page, with the hub's
// own dates (bills, paydays, to-dos, dinner) alongside.
//
// The app only reads calendars; events are still added in Apple Calendar,
// Outlook or Google, as always. Each calendar is connected with the
// private link its own app gives out (see the README). The reading is
// done by js/calendar.js; the downloading by supabase/functions/calendar.
//
// One kind of record:
//   calfeed  one connected calendar: { name, who, url, color, sort }
// What the calendars currently say is kept on this device only (it can
// always be fetched again), so the page opens instantly and works offline.

import { h, money, rerender } from '../ui.js';
import { today, addDays, occurrences } from '../money.js';
import { parseCalendar, eventsBetween, eventTiming, calendarUrl } from '../calendar.js';
import { activeBills } from './shared.js';
import { dinnerOn } from './meals.js';
import * as db from '../db.js';

const CACHE = 'calendar-v1';
const BACK = 31; // days of history kept
const AHEAD = 180; // days ahead kept
const STALE_MS = 15 * 60 * 1000;
const COLORS = ['#1f7a5a', '#2563a8', '#a8452b', '#7a4fa3', '#a37b12', '#0f7f8c', '#c2378a', '#d9631e', '#5b6b7a', '#3d9a3d'];

let start = today(); // first of the seven days on screen
let loading = false;
let problem = ''; // why the last refresh failed, if it did
let failedAt = 0; // when it failed, so it can be tried again later
let adding = null; // the "connect a calendar" form, while it's open
let coloring = null; // the calendar whose colour is being picked
let asking = null; // the event whose "Why is this here?" is open
let displayOnly = false; // a display login: it can't see the calendar records
export const calendarForDisplay = () => { displayOnly = true; };

const feeds = () => db.all('calfeed').sort((a, b) => (a.sort || 0) - (b.sort || 0));

function readCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE)) || { at: 0, events: [], errors: {} };
  } catch {
    return { at: 0, events: [], errors: {} };
  }
}

// Fetch every connected calendar and keep what's coming up.
async function refresh() {
  if (loading || !db.configured) return;
  loading = true;
  problem = '';
  try {
    const result = await db.callFunction('calendar', { action: 'fetch' });
    const from = addDays(today(), -BACK);
    const to = addDays(today(), AHEAD);
    const events = [];
    const errors = {};
    const written = {}; // how each event is written in its calendar, for "Why is this here?"
    const labels = (result.feeds || []).map((f) => ({ id: f.id, name: f.name, who: f.who, color: f.color, hidden: f.hidden || [] }));
    for (const f of result.feeds || []) {
      if (f.error) { errors[f.id] = f.error; continue; }
      for (const e of eventsBetween(parseCalendar(f.text), from, to)) {
        if (e.uid && !written[f.id + '|' + e.uid]) written[f.id + '|' + e.uid] = eventTiming(f.text, e.uid).slice(0, 4000);
        events.push({ feed: f.id, uid: e.uid, date: e.date, title: e.title, location: e.location, allDay: e.allDay, start: e.start?.getTime() || 0, end: e.end?.getTime() || 0 });
      }
    }
    localStorage.setItem(CACHE, JSON.stringify({ at: Date.now(), events, errors, labels, written }));
  } catch (err) {
    failedAt = Date.now();
    problem = /not found|failed to send|404/i.test(err?.message || '') ? "The calendar helper isn't set up on Supabase yet. See \"Family calendar\" in the README." : err?.message || "Couldn't refresh the calendars.";
  }
  loading = false;
  rerender();
}

// Refresh quietly when what we have is getting old.
function keepFresh() {
  // After a failure (the wifi dropping, say) try again in five minutes.
  if ((feeds().length > 0 || displayOnly) && (!problem || Date.now() - failedAt > 5 * 60000) && Date.now() - readCache().at > STALE_MS && navigator.onLine !== false) refresh();
}

const timeOf = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(':00', '').replace(' ', '').toLowerCase();
const dayName = (date) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
const shortDate = (date) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// Everything on the calendars between two dates, by day.
function calendarEvents(from, to) {
  const cache = readCache();
  // A display login goes by the labels that came with the events.
  const known = new Map((displayOnly ? cache.labels || [] : feeds()).map((f) => [f.id, f]));
  return cache
    .events.filter((e) => e.date >= from && e.date <= to && known.has(e.feed) && !(known.get(e.feed).hidden || []).some((x) => x.uid === e.uid)).map((e) => ({ ...e, source: known.get(e.feed) }))
    .sort((a, b) => a.date.localeCompare(b.date) || Number(b.allDay) - Number(a.allDay) || a.start - b.start);
}

// The hub's own dates in the same shape: bills, paydays, to-dos.
function hubEvents(from, to) {
  const out = [];
  for (const b of activeBills()) {
    if (!b.nextDue) continue;
    for (const date of occurrences(b.nextDue, b, from, to)) if (date >= b.nextDue) out.push({ date, title: b.name, note: money(Number(b.amount) || 0), tag: 'Bill', page: 'bills' });
  }
  for (const p of db.all('paycheck')) {
    if (!(Number(p.amount) > 0) || (!p.nextDate && !p.monthDays?.length)) continue;
    for (const date of occurrences(p.nextDate || from, p, from, to)) {
      if ((p.starts && date < p.starts) || (p.ends && date > p.ends)) continue;
      out.push({ date, title: p.name || 'Payday', note: money(Number(p.amount)), tag: 'Payday', page: 'bills' });
    }
  }
  for (const t of db.all('task')) if (!t.done && t.due && t.due >= from && t.due <= to) out.push({ date: t.due, title: t.title, note: t.who || '', tag: 'To do', page: 'tasks' });
  return out;
}

// Calendar events between two dates, for the assistant and the display.
export { keepFresh as keepCalendarFresh, timeOf };

export const eventsBetweenDates = (from, to) => calendarEvents(from, to);

// Today's calendar events, for the Home page.
export function eventsToday() {
  keepFresh();
  const now = Date.now();
  return calendarEvents(today(), today()).filter((e) => e.allDay || e.end >= now || e.start >= now);
}
export const eventTime = (e) => (e.allDay ? 'All day' : timeOf(e.start));

function renderDay(date, events, hub, now) {
  const dinner = dinnerOn(date);
  const empty = events.length === 0 && hub.length === 0 && !dinner;
  return h(
    'div',
    { class: 'cal-day' + (date === now ? ' today' : '') },
    h('div', { class: 'tx-line' }, h('strong', {}, date === now ? 'Today' : dayName(date)), h('span', { class: 'muted small' }, shortDate(date))),
    empty && h('div', { class: 'muted small' }, 'Nothing on'),
    events.map((e) =>
      h(
        'div',
        { class: 'cal-event' },
        h('span', { class: 'cal-dot', style: `background:${e.source.color || COLORS[0]}`, 'aria-hidden': 'true' }),
        h('span', { class: 'cal-time' }, e.allDay ? 'All day' : timeOf(e.start)),
        h(
          'span',
          {},
          h('button', { class: 'cal-title', 'aria-expanded': String(asking === whyKey(e)), onclick: () => { asking = asking === whyKey(e) ? null : whyKey(e); rerender(); } }, e.title),
          h('div', { class: 'muted small' }, [e.source.who || e.source.name, !e.allDay && e.end > e.start && `until ${timeOf(e.end)}`, e.location].filter(Boolean).join(' · ')),
          asking === whyKey(e) && why(e)
        )
      )
    ),
    hub.map((e) => h('div', { class: 'cal-event hub' }, h('span', { class: 'cal-dot', 'aria-hidden': 'true' }), h('span', { class: 'cal-time' }, e.tag), h('span', {}, e.title, e.note && h('span', { class: 'muted small' }, ' · ' + e.note)))),
    dinner && h('div', { class: 'cal-event hub' }, h('span', { class: 'cal-dot', 'aria-hidden': 'true' }), h('span', { class: 'cal-time' }, 'Dinner'), h('span', {}, dinner.meal, dinner.cook && h('span', { class: 'muted small' }, ' · ' + dinner.cook)))
  );
}

// "Why is this here?": how the event is written in its calendar. Only its
// title, times and repeat rule; no notes or guests.
// Hide an event from the hub: every date of it, if it repeats. The
// calendar it came from isn't touched.
function hide(e) {
  const feed = db.get(e.feed);
  if (!feed || !e.uid) return;
  if (!confirm(`Hide "${e.title}" from the hub? If it repeats, every date is hidden. Your calendar isn't changed, and you can show it again under Calendars.`)) return;
  db.put('calfeed', { ...feed, hidden: [...(feed.hidden || []).filter((x) => x.uid !== e.uid), { uid: e.uid, title: e.title }] });
  asking = null;
  rerender();
}

const whyKey = (e) => `${e.feed}|${e.uid}|${e.date}|${e.start}`;
function why(e) {
  const text = [`Shown: ${e.date} ${e.allDay ? 'all day' : timeOf(e.start)} · ${e.source.name}`, readCache().written?.[e.feed + '|' + e.uid] || '(Tap "Check now" below, then open this again.)'].join('\n');
  return h(
    'div',
    { class: 'cal-why' },
    h('div', { class: 'muted small' }, 'How this event is written in the calendar. If it shouldn\'t be here, copy this and send it along.'),
    h('pre', {}, text),
    !displayOnly && h('button', { class: 'link', onclick: () => hide(e) }, 'Hide from the hub'),
    !displayOnly && ' · ',
    h('button', { class: 'link', onclick: (ev) => { navigator.clipboard?.writeText(text); ev.target.textContent = 'Copied'; } }, 'Copy')
  );
}

// A row of colours to choose from.
const swatches = (current, pick) =>
  h(
    'div',
    { class: 'cal-swatches', role: 'group', 'aria-label': 'Colour' },
    COLORS.map((c) => h('button', { type: 'button', class: 'cal-swatch' + (c === current ? ' on' : ''), style: `background:${c}`, 'aria-label': `Colour ${COLORS.indexOf(c) + 1}`, 'aria-pressed': String(c === current), onclick: () => pick(c) }))
  );

// The list of connected calendars, and the form to connect another.
function renderFeeds(list, errors) {
  const form =
    adding &&
    h(
      'form',
      {
        class: 'stack-form',
        onsubmit: (e) => {
          e.preventDefault();
          const url = calendarUrl(adding.url);
          if (!adding.name.trim()) adding.error = 'Give it a name, like "Dad work".';
          else if (!url) adding.error = "That doesn't look like a calendar link. It should start with https:// or webcal://.";
          else {
            db.put('calfeed', { name: adding.name.trim(), who: adding.who.trim(), url, color: adding.color, sort: Date.now() });
            adding = null;
            localStorage.removeItem(CACHE); // fetch everything again, with the new one
            db.sync().then(refresh);
          }
          rerender();
        },
      },
      h(
        'div',
        { class: 'fields' },
        h('label', { class: 'field' }, h('span', {}, 'Name'), h('input', { type: 'text', value: adding.name, placeholder: 'Dad work', data: { key: 'cal-name' }, oninput: (e) => (adding.name = e.target.value) })),
        h('label', { class: 'field' }, h('span', {}, 'Whose'), h('input', { type: 'text', value: adding.who, placeholder: 'Optional', data: { key: 'cal-who' }, oninput: (e) => (adding.who = e.target.value) }))
      ),
      h('label', { class: 'field' }, h('span', {}, 'Calendar link'), h('input', { type: 'text', inputmode: 'url', value: adding.url, placeholder: 'https://… or webcal://…', autocapitalize: 'off', autocomplete: 'off', data: { key: 'cal-url' }, oninput: (e) => (adding.url = e.target.value) })),
      h('div', { class: 'field' }, h('span', {}, 'Colour'), swatches(adding.color, (c) => { adding.color = c; rerender(); })),
      adding.error && h('p', { class: 'warn small' }, adding.error),
      h('div', { class: 'button-row' }, h('button', { type: 'submit', class: 'primary' }, 'Connect'), h('button', { type: 'button', onclick: () => { adding = null; rerender(); } }, 'Cancel')),
      h(
        'div',
        { class: 'muted small cal-help' },
        h('p', {}, 'Each calendar app can give out a private link that lets this page read the calendar. Anyone who has the link can read that calendar, so treat it like a password.'),
        h('p', {}, h('strong', {}, 'Apple: '), 'in the Calendar app, tap the "i" beside the calendar, turn on Public Calendar, then Share Link.'),
        h('p', {}, h('strong', {}, 'Outlook (Microsoft 365): '), 'in Outlook on the web, Settings > Calendar > Shared calendars > Publish a calendar. Copy the ICS link.'),
        h('p', {}, h('strong', {}, 'Google: '), 'in Google Calendar on a computer, Settings > the calendar > Integrate calendar. Copy the "Secret address in iCal format".'),
        h('p', {}, 'A work account may have this switched off by whoever runs it.')
      )
    );

  return h(
    'div',
    { class: 'card' },
    h('div', { class: 'list-head' }, h('h2', {}, 'Calendars'), !adding && h('button', { class: 'link', onclick: () => { adding = { name: '', who: '', url: '', error: '', color: COLORS.find((c) => !list.some((f) => f.color === c)) || COLORS[list.length % COLORS.length] }; rerender(); } }, 'Connect a calendar')),
    list.length === 0 && !adding && h('p', { class: 'muted' }, "Connect the family's calendars to see everyone's week in one place. Bills, paydays, to-dos and dinner are already here."),
    list.map((f) => [
      h(
        'div',
        { class: 'tx-line cal-feed' },
        h(
          'span',
          {},
          h('button', { class: 'cal-dot pick', style: `background:${f.color || COLORS[0]}`, 'aria-label': `Change the colour of ${f.name}`, 'aria-expanded': String(coloring === f.id), onclick: () => { coloring = coloring === f.id ? null : f.id; rerender(); } }),
          ' ',
          f.name,
          f.who && h('span', { class: 'muted small' }, ' · ' + f.who),
          errors[f.id] && h('div', { class: 'warn small' }, errors[f.id]),
          (f.hidden || []).map((x) => h('div', { class: 'muted small' }, `Hidden: ${x.title} `, h('button', { class: 'link', 'aria-label': `Show ${x.title} again`, onclick: () => { db.put('calfeed', { ...f, hidden: f.hidden.filter((y) => y.uid !== x.uid) }); rerender(); } }, 'Show again')))
        ),
        h('button', { class: 'link', onclick: () => { if (confirm(`Disconnect "${f.name}"? Its events leave this page; the calendar itself isn't touched.`)) { db.remove(f.id); rerender(); } } }, 'Disconnect')
      ),
      coloring === f.id && swatches(f.color || COLORS[0], (c) => { db.put('calfeed', { ...f, color: c }); coloring = null; rerender(); }),
    ]),
    form
  );
}

export function renderCalendar() {
  keepFresh();
  const now = today();
  const end = addDays(start, 6);
  const list = feeds();
  const cache = readCache();
  const events = calendarEvents(start, end);
  const hub = hubEvents(start, end);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const outOfRange = list.length > 0 && (start < addDays(now, -BACK) || end > addDays(now, AHEAD));

  const nav = h(
    'div',
    { class: 'week-nav' },
    h('button', { 'aria-label': 'Earlier', onclick: () => { start = addDays(start, -7); rerender(); } }, '‹'),
    h('div', {}, h('strong', {}, `${shortDate(start)} – ${shortDate(end)}`), start !== now && h('button', { class: 'link', onclick: () => { start = now; rerender(); } }, 'Back to today')),
    h('button', { 'aria-label': 'Later', onclick: () => { start = addDays(start, 7); rerender(); } }, '›')
  );

  const status =
    (list.length > 0 || displayOnly) &&
    h(
      'p',
      { class: 'muted small cal-status' },
      !db.configured ? 'Calendars refresh once the app is connected to Supabase.' : loading ? 'Checking the calendars…' : problem ? h('span', { class: 'warn' }, problem) : cache.at ? `Calendars checked ${new Date(cache.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.` : '',
      ' ',
      db.configured && !loading && h('button', { class: 'link', onclick: () => { problem = ''; refresh(); rerender(); } }, 'Check now')
    );

  return [
    nav,
    h('div', { class: 'card' }, days.map((date) => renderDay(date, events.filter((e) => e.date === date), hub.filter((e) => e.date === date), now))),
    outOfRange && h('p', { class: 'muted small' }, `Calendar events are kept from a month back to about six months ahead; outside that only the hub's own dates show.`),
    status,
    // Connecting calendars is for the parents' logins.
    !displayOnly && renderFeeds(list, cache.errors || {}),
    h('p', { class: 'muted small' }, "This page only reads the calendars. Add or change events where you always have, in Apple Calendar, Outlook or Google, and they show up here within a few minutes."),
  ];
}
