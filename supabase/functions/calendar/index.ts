// Server-side helper for the family calendar. It runs on Supabase, not in
// the browser, because a browser isn't allowed to read another website's
// calendar file directly.
//
// The app calls it with { action: 'fetch' }. It looks up the calendar
// links the family has saved in the app, downloads each one, and hands
// the text back for the app to read. It only ever fetches those saved
// links; it can't be pointed at an address of the caller's choosing.
//
// A kitchen-display login (see supabase/setup-display.sql) may call it too.
// It never sees the links themselves, only each calendar's name and colour.
//
// It needs no settings of its own.

export const VERSION = 3;
const MAX_BYTES = 4 * 1024 * 1024; // a busy work calendar is 1-2 MB
const TIMEOUT_MS = 12000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// ---------- Pure helpers (tested in tests/calendar-fn.test.js) ----------

// The address to download, or null if it isn't a public https web link.
// Addresses inside a private network are refused.
export function safeUrl(text) {
  let url;
  try {
    url = new URL(String(text || '').trim().replace(/^webcals?:\/\//i, 'https://'));
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')) return null;
  if (/(^|\.)(localhost|local|internal|lan|home|test)$/.test(host)) return null;
  return url.href;
}

// Download one calendar. Returns { text } or { error }.
export async function fetchFeed(link, fetchFn = fetch) {
  const url = safeUrl(link);
  if (!url) return { error: "That isn't a calendar link. It should start with https:// or webcal://." };
  try {
    const res = await fetchFn(url, { headers: { Accept: 'text/calendar, text/plain, */*' }, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return { error: `The calendar's website said no (${res.status}). The link may have been turned off or replaced.` };
    const text = await res.text();
    if (text.length > MAX_BYTES) return { error: 'That calendar is too big to read.' };
    if (!/BEGIN:VCALENDAR/i.test(text)) return { error: "That link didn't return a calendar. Check it's the iCal (.ics) link, not the link to a web page." };
    return { text };
  } catch (err) {
    return { error: err?.name === 'TimeoutError' ? "The calendar's website took too long to answer." : "Couldn't reach the calendar's website." };
  }
}

export async function run(action, feeds, fetchFn = fetch) {
  if (action === 'status') return { version: VERSION };
  if (action === 'fetch') {
    const results = await Promise.all(feeds.slice(0, 12).map(async (f) => ({ id: f.id, name: f.name || '', who: f.who || '', color: f.color || '', hidden: f.hidden || [], ...(await fetchFeed(f.url, fetchFn)) })));
    return { version: VERSION, feeds: results };
  }
  throw new Error('Unknown action.');
}

// ---------- The web entry point ----------

async function handle(req) {
  const reply = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  try {
    const env = Deno.env.toObject();
    const { createClient } = await import('npm:@supabase/supabase-js@2');
    const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

    // Only signed-in family members, or a kitchen-display login.
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
    const { data: auth } = await db.auth.getUser(jwt);
    if (!auth?.user) return reply({ error: 'Please sign in again.' }, 401);
    const { data: member } = await db.from('members').select('user_id').eq('user_id', auth.user.id);
    if (!member?.length) {
      // The viewers table only exists once the display has been set up.
      const { data: viewer } = await db.from('viewers').select('user_id').eq('user_id', auth.user.id);
      if (!viewer?.length) return reply({ error: 'This login is not on the family list.' }, 403);
    }

    const body = await req.json();
    let feeds = [];
    if (body.action === 'fetch') {
      const { data, error } = await db.from('records').select('id, data').eq('kind', 'calfeed').eq('deleted', false);
      if (error) throw new Error(error.message);
      feeds = (data || []).map((r) => ({ id: r.id, url: r.data?.url, name: r.data?.name, who: r.data?.who, color: r.data?.color, hidden: r.data?.hidden }));
    }
    return reply(await run(body.action, feeds));
  } catch (err) {
    return reply({ error: err.message || 'Something went wrong.' }, 400);
  }
}

if (typeof Deno !== 'undefined') Deno.serve(handle);
