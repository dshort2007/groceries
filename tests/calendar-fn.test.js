// Run with: npm test
// The calendar helper is written for Supabase's server, so it's copied to
// a .mjs file to load here, the same way the Kroger tests do it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const copy = join(mkdtempSync(join(tmpdir(), 'calendar-')), 'fn.mjs');
copyFileSync(new URL('../supabase/functions/calendar/index.ts', import.meta.url), copy);
const { safeUrl, run } = await import(pathToFileURL(copy).href);

test('only public https calendar links are fetched', () => {
  assert.equal(safeUrl('webcal://p01-caldav.icloud.com/published/2/abc'), 'https://p01-caldav.icloud.com/published/2/abc');
  assert.equal(safeUrl('https://outlook.office365.com/owa/calendar/x/calendar.ics'), 'https://outlook.office365.com/owa/calendar/x/calendar.ics');
  for (const bad of ['http://example.com/a.ics', 'https://localhost/a.ics', 'https://192.168.1.10/a.ics', 'https://[::1]/a.ics', 'https://printer.local/a.ics', 'https://user:pw@example.com/a.ics', 'file:///etc/passwd', 'nonsense', '']) {
    assert.equal(safeUrl(bad), null, bad);
  }
});

test('fetch hands back each calendar, or says plainly why not', async () => {
  const fakeFetch = async (url) => {
    if (url.includes('good')) return { ok: true, text: async () => 'BEGIN:VCALENDAR\nEND:VCALENDAR' };
    if (url.includes('page')) return { ok: true, text: async () => '<html>Sign in</html>' };
    return { ok: false, status: 404, text: async () => '' };
  };
  const { feeds } = await run('fetch', [{ id: 'a', url: 'https://x.example.com/good.ics' }, { id: 'b', url: 'https://x.example.com/page' }, { id: 'c', url: 'https://x.example.com/gone.ics' }, { id: 'd', url: 'ftp://x' }], fakeFetch);
  assert.equal(feeds[0].text, 'BEGIN:VCALENDAR\nEND:VCALENDAR');
  assert.match(feeds[1].error, /didn't return a calendar/);
  assert.match(feeds[2].error, /404/);
  assert.match(feeds[3].error, /isn't a calendar link/);
});
