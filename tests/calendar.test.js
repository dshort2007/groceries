// Run with: npm test
process.env.TZ = 'America/New_York'; // "this device" for these tests

import test from 'node:test';
import assert from 'node:assert/strict';
import { eventTiming, parseCalendar, eventsBetween, calendarUrl } from '../js/calendar.js';

const cal = (...events) => ['BEGIN:VCALENDAR', ...events.flatMap((lines) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
const list = (text, from, to) => eventsBetween(parseCalendar(text), from, to).map((e) => `${e.date} ${e.allDay ? 'all-day' : e.start.toISOString().slice(11, 16)} ${e.title}`);

test('reads one-off events: timed in a zone, in UTC, and all-day', () => {
  const text = cal(
    ['UID:1', 'SUMMARY:Dentist', 'DTSTART;TZID=America/New_York:20261223T143000', 'DTEND;TZID=America/New_York:20261223T153000', 'LOCATION:12 Main St\\, Suite 4'],
    ['UID:2', 'SUMMARY:Call', 'DTSTART:20261224T010000Z', 'DTEND:20261224T013000Z'],
    ['UID:3', 'SUMMARY:Trip', 'DTSTART;VALUE=DATE:20261226', 'DTEND;VALUE=DATE:20261229'],
    ['UID:4', 'SUMMARY:Gone', 'STATUS:CANCELLED', 'DTSTART:20261224T150000Z']
  );
  assert.deepEqual(list(text, '2026-12-22', '2026-12-31'), [
    '2026-12-23 19:30 Dentist',
    '2026-12-23 01:00 Call', // 8pm the evening before, Eastern
    '2026-12-26 all-day Trip',
    '2026-12-27 all-day Trip',
    '2026-12-28 all-day Trip',
  ]);
  const [dentist] = eventsBetween(parseCalendar(text), '2026-12-23', '2026-12-23');
  assert.equal(dentist.location, '12 Main St, Suite 4');
  assert.equal(dentist.end - dentist.start, 3600000);
});

test('a weekly event keeps its clock time across a clock change, and skips left-out dates', () => {
  // Outlook style: Windows zone name, wrapped line, a date left out.
  const text = cal([
    'UID:5', 'SUMMARY:Staff mee', ' ting',
    'DTSTART;TZID=Eastern Standard Time:20261020T090000', 'DTEND;TZID=Eastern Standard Time:20261020T100000',
    'RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20261117T140000Z', 'EXDATE;TZID=Eastern Standard Time:20261103T090000',
  ]);
  assert.deepEqual(list(text, '2026-10-01', '2026-12-31'), [
    '2026-10-20 13:00 Staff meeting',
    '2026-10-27 13:00 Staff meeting',
    '2026-11-10 14:00 Staff meeting', // after clocks go back: still 9am
    '2026-11-17 14:00 Staff meeting',
  ]);
});

test('repeats: every other week on two days, the 2nd Tuesday, a count, and yearly', () => {
  const text = cal(
    ['UID:6', 'SUMMARY:Practice', 'DTSTART;VALUE=DATE:20261201', 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH'],
    ['UID:7', 'SUMMARY:Board', 'DTSTART;VALUE=DATE:20261013', 'RRULE:FREQ=MONTHLY;BYDAY=2TU'],
    ['UID:8', 'SUMMARY:Pill', 'DTSTART;VALUE=DATE:20261230', 'RRULE:FREQ=DAILY;COUNT=2'],
    ['UID:9', 'SUMMARY:Birthday', 'DTSTART;VALUE=DATE:20151219', 'RRULE:FREQ=YEARLY']
  );
  assert.deepEqual(list(text, '2026-12-01', '2026-12-31'), [
    '2026-12-01 all-day Practice',
    '2026-12-03 all-day Practice',
    '2026-12-08 all-day Board',
    '2026-12-15 all-day Practice',
    '2026-12-17 all-day Practice',
    '2026-12-19 all-day Birthday',
    '2026-12-29 all-day Practice',
    '2026-12-30 all-day Pill',
    '2026-12-31 all-day Pill',
    '2026-12-31 all-day Practice',
  ]);
});

test('one date of a repeating event that was moved replaces the regular one', () => {
  const text = cal(
    ['UID:10', 'SUMMARY:Lesson', 'DTSTART;TZID=America/New_York:20261207T160000', 'DURATION:PT30M', 'RRULE:FREQ=WEEKLY'],
    ['UID:10', 'SUMMARY:Lesson (moved)', 'RECURRENCE-ID;TZID=America/New_York:20261214T160000', 'DTSTART;TZID=America/New_York:20261215T170000', 'DURATION:PT30M']
  );
  assert.deepEqual(list(text, '2026-12-07', '2026-12-22'), ['2026-12-07 21:00 Lesson', '2026-12-15 22:00 Lesson (moved)', '2026-12-21 21:00 Lesson']);
});

test('calendar links: webcal is https, and only real web links pass', () => {
  assert.equal(calendarUrl(' webcal://p01-caldav.icloud.com/published/2/abc '), 'https://p01-caldav.icloud.com/published/2/abc');
  assert.equal(calendarUrl('https://calendar.google.com/calendar/ical/x/basic.ics'), 'https://calendar.google.com/calendar/ical/x/basic.ics');
  assert.equal(calendarUrl('http://example.com/a.ics'), '');
  assert.equal(calendarUrl('my calendar'), '');
});

test('a cancelled date of a repeating event is left out, and "every weekday" skips weekends', () => {
  const text = cal(
    ['UID:20', 'SUMMARY:Work Out', 'DTSTART;TZID=America/New_York:20261216T153000', 'DURATION:PT1H', 'RRULE:FREQ=WEEKLY'],
    ['UID:20', 'SUMMARY:Work Out', 'STATUS:CANCELLED', 'RECURRENCE-ID;TZID=America/New_York:20261223T153000', 'DTSTART;TZID=America/New_York:20261223T153000', 'DURATION:PT1H'],
    ['UID:21', 'SUMMARY:Walk', 'DTSTART;VALUE=DATE:20261224', 'RRULE:FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR'],
    ['UID:22', 'SUMMARY:Pool', 'DTSTART;VALUE=DATE:20260601', 'RRULE:FREQ=WEEKLY;BYMONTH=6,7,8']
  );
  assert.deepEqual(list(text, '2026-12-16', '2026-12-30'), [
    '2026-12-16 20:30 Work Out',
    '2026-12-24 all-day Walk',
    '2026-12-25 all-day Walk',
    '2026-12-28 all-day Walk',
    '2026-12-29 all-day Walk',
    '2026-12-30 all-day Walk',
    '2026-12-30 20:30 Work Out',
  ]);
});

test('how an event is written: timing lines only, for every part of the event', () => {
  const text = cal(
    ['UID:30', 'SUMMARY:Work Out', 'DESCRIPTION:private notes', 'ATTENDEE:mailto:someone@example.com', 'DTSTART;TZID=America/New_York:20261216T153000', 'RRULE:FREQ=WEEKLY', 'EXDATE;TZID=America/New_York:20261223T153000'],
    ['UID:31', 'SUMMARY:Other', 'DTSTART:20261216T100000Z'],
    ['UID:30', 'SUMMARY:Work Out', 'RECURRENCE-ID;TZID=America/New_York:20261230T153000', 'DTSTART;TZID=America/New_York:20261230T170000']
  );
  assert.equal(
    eventTiming(text, '30'),
    'SUMMARY:Work Out\nDTSTART;TZID=America/New_York:20261216T153000\nRRULE:FREQ=WEEKLY\nEXDATE;TZID=America/New_York:20261223T153000\n--\nSUMMARY:Work Out\nRECURRENCE-ID;TZID=America/New_York:20261230T153000\nDTSTART;TZID=America/New_York:20261230T170000'
  );
});
