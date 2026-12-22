// Reading calendars. Apple, Outlook and Google can each publish a calendar
// as a private web link to a file in the same standard format ("iCalendar",
// a .ics file). This file turns that text into a plain list of events,
// including working out every date of an event that repeats.
// No screen code here, so it can be tested (tests/calendar.test.js).

const pad = (n) => String(n).padStart(2, '0');
const isoDate = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

// Outlook names time zones the Windows way. These are the ones a US family
// is likely to meet; anything else falls back to the device's own zone.
const WINDOWS_ZONES = {
  'Eastern Standard Time': 'America/New_York',
  'US Eastern Standard Time': 'America/Indiana/Indianapolis',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'US Mountain Standard Time': 'America/Phoenix',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Alaskan Standard Time': 'America/Anchorage',
  'Hawaiian Standard Time': 'Pacific/Honolulu',
  'Atlantic Standard Time': 'America/Halifax',
  'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'UTC',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Romance Standard Time': 'Europe/Paris',
  UTC: 'UTC',
};

const formatters = new Map();
function zoneOf(name) {
  if (!name) return null;
  const zone = WINDOWS_ZONES[name] || name;
  if (!formatters.has(zone)) {
    try {
      formatters.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
    } catch {
      formatters.set(zone, null); // a zone this device doesn't know
    }
  }
  return formatters.get(zone) ? zone : null;
}

// The moment a clock in `zone` reads the given date and time.
// With no zone, it's the device's own clock.
export function wallToDate(w, zone) {
  const z = zoneOf(zone);
  if (!z) return new Date(w.y, w.m - 1, w.d, w.h, w.mi, w.s);
  const wanted = Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s);
  let guess = wanted;
  // See what the zone's clock reads at our guess and correct by the
  // difference. Twice, in case the first step crosses a clock change.
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(formatters.get(z).formatToParts(new Date(guess)).map((x) => [x.type, Number(x.value)]));
    guess += wanted - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  }
  return new Date(guess);
}

// "20261224T183000Z" and friends, as the numbers on the clock.
function parseStamp(value) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?)?(Z)?$/.exec(String(value).trim());
  if (!m) return null;
  return { y: +m[1], m: +m[2], d: +m[3], h: +(m[4] || 0), mi: +(m[5] || 0), s: +(m[6] || 0), allDay: m[4] === undefined, utc: !!m[7] };
}

const unescape = (text) => String(text).replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

// Split one line into its name, its extra settings, and its value:
//   DTSTART;TZID=America/New_York:20261224T180000
function parseLine(line) {
  let quoted = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ':' && !quoted) { colon = i; break; }
  }
  if (colon < 0) return null;
  const [name, ...rest] = line.slice(0, colon).split(';');
  const params = {};
  for (const p of rest) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name: name.toUpperCase(), params, value: line.slice(colon + 1) };
}

function parseDuration(value) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
  if (!m) return 0;
  const ms = ((+m[2] || 0) * 7 + (+m[3] || 0)) * 86400000 + (+m[4] || 0) * 3600000 + (+m[5] || 0) * 60000 + (+m[6] || 0) * 1000;
  return m[1] === '-' ? -ms : ms;
}

function parseRule(value) {
  const rule = {};
  for (const part of value.split(';')) {
    const [k, v] = part.split('=');
    if (k && v) rule[k.toUpperCase()] = v;
  }
  return rule.FREQ ? rule : null;
}

// How one event is written in a calendar file: just the lines that decide
// when it shows (no notes, guests or links). For working out why an event
// appears when it shouldn't.
const TIMING = ['SUMMARY', 'DTSTART', 'DTEND', 'DURATION', 'RRULE', 'RDATE', 'EXDATE', 'RECURRENCE-ID', 'STATUS', 'SEQUENCE'];
export function eventTiming(text, uid) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const out = [];
  let block = null;
  let depth = 0;
  for (const line of lines) {
    const upper = line.trim().toUpperCase();
    if (upper === 'BEGIN:VEVENT') { block = []; depth = 0; continue; }
    if (!block) continue;
    if (upper.startsWith('BEGIN:')) { depth++; continue; }
    if (upper.startsWith('END:') && depth > 0) { depth--; continue; }
    if (upper === 'END:VEVENT') {
      if (block.some((l) => /^UID[;:]/i.test(l) && l.slice(l.indexOf(':') + 1).trim() === uid)) out.push(block.filter((l) => TIMING.includes(l.split(/[;:]/)[0].toUpperCase())).join('\n'));
      block = null;
      continue;
    }
    if (depth === 0) block.push(line);
  }
  return out.join('\n--\n');
}

// Turn a calendar file into its events. Each has: uid, title, location,
// start (clock numbers), zone, allDay, length (ms, or days when all-day),
// rule, skip (dates left out of a repeat) and moved (the original date,
// when this is one changed date of a repeating event).
export function parseCalendar(text) {
  // Long lines are wrapped onto the next line with a leading space.
  const lines = String(text || '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const events = [];
  let ev = null;
  let depth = 0; // inside an alarm or other nested block
  for (const raw of lines) {
    const line = parseLine(raw);
    if (!line) continue;
    if (line.name === 'BEGIN') {
      if (line.value.trim().toUpperCase() === 'VEVENT') { ev = { skip: [] }; depth = 0; } else if (ev) depth++;
      continue;
    }
    if (line.name === 'END') {
      if (line.value.trim().toUpperCase() === 'VEVENT') {
        // A cancelled event is dropped, unless it is one cancelled date of a
        // repeating event: that is kept so it can take the regular one's place.
        if (ev?.start && (!ev.cancelled || ev.moved)) events.push(finish(ev));
        ev = null;
      } else if (ev && depth > 0) depth--;
      continue;
    }
    if (!ev || depth > 0) continue;
    const { name, params, value } = line;
    if (name === 'UID') ev.uid = value.trim();
    else if (name === 'SUMMARY') ev.title = unescape(value).trim();
    else if (name === 'LOCATION') ev.location = unescape(value).trim();
    else if (name === 'STATUS') ev.cancelled = value.trim().toUpperCase() === 'CANCELLED';
    else if (name === 'DTSTART') { ev.start = parseStamp(value); ev.zone = params.TZID || ''; }
    else if (name === 'DTEND') { ev.end = parseStamp(value); ev.endZone = params.TZID || ''; }
    else if (name === 'DURATION') ev.duration = parseDuration(value);
    else if (name === 'RRULE') ev.rule = parseRule(value);
    else if (name === 'EXDATE') for (const v of value.split(',')) { const s = parseStamp(v); if (s) ev.skip.push({ stamp: s, zone: params.TZID || '' }); }
    else if (name === 'RECURRENCE-ID') { const s = parseStamp(value); if (s) ev.moved = { stamp: s, zone: params.TZID || '' }; }
  }
  return events;
}

const instant = (stamp, zone) => (stamp.utc ? new Date(Date.UTC(stamp.y, stamp.m - 1, stamp.d, stamp.h, stamp.mi, stamp.s)) : wallToDate(stamp, zone));
const dayNumber = (s) => Math.round(Date.UTC(s.y, s.m - 1, s.d) / 86400000);

function finish(ev) {
  const allDay = ev.start.allDay;
  let length;
  if (allDay) {
    // An all-day event's end is the morning after its last day.
    length = ev.end ? Math.max(1, dayNumber(ev.end) - dayNumber(ev.start)) : Math.max(1, Math.round((ev.duration || 0) / 86400000));
  } else {
    length = ev.end ? Math.max(0, instant(ev.end, ev.endZone || ev.zone) - instant(ev.start, ev.zone)) : Math.max(0, ev.duration || 0);
  }
  return { cancelled: !!ev.cancelled, uid: ev.uid || '', title: ev.title || '(No title)', location: ev.location || '', start: ev.start, zone: ev.start.utc ? 'UTC' : ev.zone, allDay, length, rule: ev.rule || null, skip: ev.skip, moved: ev.moved || null };
}

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const weekdayOf = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const fromDayNumber = (n) => { const d = new Date(n * 86400000); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; };

// The days in one month that a rule like "2nd Tuesday" or "the 15th" means.
function monthDays(rule, y, m, fallbackDay) {
  const last = daysInMonth(y, m);
  let days = [];
  if (rule.BYDAY) {
    for (const item of rule.BYDAY.split(',')) {
      const match = /^([+-]?\d+)?([A-Z]{2})$/.exec(item.trim().toUpperCase());
      if (!match) continue;
      const wanted = DAYS.indexOf(match[2]);
      const hits = [];
      for (let d = 1; d <= last; d++) if (weekdayOf(y, m, d) === wanted) hits.push(d);
      if (match[1]) {
        const n = Number(match[1]);
        const pick = n > 0 ? hits[n - 1] : hits[hits.length + n];
        if (pick) days.push(pick);
      } else days.push(...hits);
    }
    days.sort((a, b) => a - b);
    if (rule.BYSETPOS) {
      days = rule.BYSETPOS.split(',').map(Number).map((n) => (n > 0 ? days[n - 1] : days[days.length + n])).filter(Boolean);
    }
  } else if (rule.BYMONTHDAY) {
    days = rule.BYMONTHDAY.split(',').map(Number).map((n) => (n > 0 ? n : last + 1 + n)).filter((d) => d >= 1 && d <= last);
  } else if (fallbackDay <= last) days = [fallbackDay];
  return [...new Set(days)].sort((a, b) => a - b);
}

// Every date a repeating event lands on, as { y, m, d }, in order, from its
// first date up to `untilDay` (a day number). Stops at the rule's own end.
function* repeatDates(ev, untilDay) {
  const { rule, start } = ev;
  const every = Math.max(1, Number(rule.INTERVAL) || 1);
  const startDay = dayNumber(start);
  const freq = rule.FREQ.toUpperCase();
  if (freq === 'DAILY') {
    // "Every weekday" is often written as daily, limited to certain days.
    const only = rule.BYDAY ? rule.BYDAY.split(',').map((x) => DAYS.indexOf(x.trim().toUpperCase().slice(-2))) : null;
    for (let n = startDay; n <= untilDay; n += every) {
      const date = fromDayNumber(n);
      if (!only || only.includes(weekdayOf(date.y, date.m, date.d))) yield date;
    }
  } else if (freq === 'WEEKLY') {
    const wanted = rule.BYDAY ? rule.BYDAY.split(',').map((x) => DAYS.indexOf(x.trim().toUpperCase().slice(-2))).filter((x) => x >= 0) : [weekdayOf(start.y, start.m, start.d)];
    const weekStarts = Math.max(0, DAYS.indexOf((rule.WKST || 'MO').toUpperCase()));
    // Back up to the start of the first week, then walk a week at a time.
    const first = startDay - ((weekdayOf(start.y, start.m, start.d) - weekStarts + 7) % 7);
    for (let week = first; week <= untilDay; week += 7 * every) {
      for (let i = 0; i < 7; i++) {
        const n = week + i;
        if (n < startDay || n > untilDay) continue;
        const date = fromDayNumber(n);
        if (wanted.includes(weekdayOf(date.y, date.m, date.d))) yield date;
      }
    }
  } else if (freq === 'MONTHLY' || freq === 'YEARLY') {
    const step = freq === 'YEARLY' ? 12 * every : every;
    const months = freq === 'YEARLY' && rule.BYMONTH ? rule.BYMONTH.split(',').map(Number) : null;
    for (let i = 0; i < 1200; i += step) {
      // A yearly rule can name several months; otherwise it's the start's.
      for (const month of months || [start.m]) {
        const index = start.y * 12 + (month - 1) + i;
        const y = Math.floor(index / 12);
        const m = (index % 12) + 1;
        if (dayNumber({ y, m, d: 1 }) > untilDay) return;
        for (const d of monthDays(rule, y, m, start.d)) {
          const n = dayNumber({ y, m, d });
          if (n >= startDay && n <= untilDay) yield { y, m, d };
        }
      }
    }
  }
}

const localDate = (date) => isoDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
const stampKey = (stamp, zone, allDay) => (allDay ? 'd' + dayNumber(stamp) : 't' + instant(stamp, zone).getTime());

// Everything that happens from `from` to `to` (both 'YYYY-MM-DD', counted
// on this device's clock), one entry per day an event touches, in order:
//   { date, title, location, allDay, start, end }   start and end are Dates
export function eventsBetween(events, from, to) {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  const fromDay = dayNumber({ y: fy, m: fm, d: fd });
  const toDay = dayNumber({ y: ty, m: tm, d: td });
  const out = [];

  // One date of a repeating event that was changed or cancelled on its own
  // replaces the regular one, so note which those are.
  const replaced = new Set();
  for (const ev of events) if (ev.moved && ev.uid) replaced.add(ev.uid + '|' + stampKey(ev.moved.stamp, ev.moved.zone || ev.zone, ev.moved.stamp.allDay));

  const add = (ev, on) => {
    if (ev.allDay) {
      const first = dayNumber(on);
      for (let n = Math.max(first, fromDay); n < first + ev.length && n <= toDay; n++) {
        const d = fromDayNumber(n);
        out.push({ uid: ev.uid, date: isoDate(d.y, d.m, d.d), title: ev.title, location: ev.location, allDay: true, start: null, end: null });
      }
      return;
    }
    const start = instant({ ...ev.start, ...on }, ev.zone);
    const date = localDate(start);
    if (date < from || date > to) return;
    out.push({ uid: ev.uid, date, title: ev.title, location: ev.location, allDay: false, start, end: new Date(start.getTime() + ev.length) });
  };

  for (const ev of events) {
    if (ev.cancelled) continue;
    if (!ev.rule) {
      add(ev, { y: ev.start.y, m: ev.start.m, d: ev.start.d });
      continue;
    }
    const skip = new Set(ev.skip.map((s) => stampKey(s.stamp, s.zone || ev.zone, ev.allDay || s.stamp.allDay)));
    let left = ev.rule.COUNT ? Number(ev.rule.COUNT) : Infinity;
    const untilStamp = ev.rule.UNTIL ? parseStamp(ev.rule.UNTIL) : null;
    const until = untilStamp ? (untilStamp.allDay ? null : instant(untilStamp, ev.zone)) : null;
    const untilDay = untilStamp?.allDay ? dayNumber(untilStamp) : Infinity;
    const months = ev.rule.BYMONTH && ev.rule.FREQ.toUpperCase() !== 'YEARLY' ? ev.rule.BYMONTH.split(',').map(Number) : null;
    // A day's slack either side covers time zones and long all-day events.
    for (const on of repeatDates(ev, toDay + 1)) {
      if (left-- <= 0) break;
      const n = dayNumber(on);
      if (n > untilDay) break;
      // "Only in these months", on a daily, weekly or monthly repeat.
      if (months && !months.includes(on.m)) continue;
      const stamp = { ...ev.start, ...on };
      if (until && instant(stamp, ev.zone) > until) break;
      if (n + (ev.allDay ? ev.length : 1) < fromDay) continue;
      const key = stampKey(stamp, ev.zone, ev.allDay);
      if (skip.has(key) || skip.has('d' + n) || (ev.uid && replaced.has(ev.uid + '|' + key))) continue;
      add(ev, on);
    }
  }

  return out.sort((a, b) => a.date.localeCompare(b.date) || Number(b.allDay) - Number(a.allDay) || (a.start?.getTime() || 0) - (b.start?.getTime() || 0) || a.title.localeCompare(b.title));
}

// Calendar apps hand out links starting "webcal://"; it's the same
// address as "https://". Returns '' for anything that isn't a web link.
export function calendarUrl(text) {
  const url = String(text || '').trim().replace(/^webcals?:\/\//i, 'https://');
  return /^https:\/\/[^\s/]+\.[^\s/]+\/\S*$/i.test(url) ? url : '';
}
