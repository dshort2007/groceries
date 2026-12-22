// Server-side helper for the "Ask" page. It runs on Supabase, not in the
// browser, because it holds the family's Anthropic API key.
//
// The app sends { action: 'ask', snapshot, messages }:
//   snapshot  a plain-text summary of where the family's money, bills,
//             to-dos, meals and calendar stand right now (built in the
//             browser by js/assistant.js)
//   messages  the conversation so far: [{ role: 'user' | 'assistant', content }]
// and gets back { text }. Claude only reads what it's sent; it can't
// change anything in the app.
//
// Each question is billed to the Anthropic account the key belongs to.
//
// Settings it needs (Supabase > Edge Functions > Secrets):
//   ANTHROPIC_API_KEY

export const VERSION = 1;
const MODEL = 'claude-opus-5-6';
const MAX_SNAPSHOT = 200_000; // characters; a year of a busy family is well under
const MAX_TURNS = 30;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const INSTRUCTIONS = `You are the assistant inside DCHome Hub, a private app one family uses to run their household: an envelope budget, bills, debts, groceries, meals, a to-do list, a shared calendar and a document list.

The people asking are the parents. They are not accountants or software people, so answer the way a sensible friend who is good with money would: plainly, briefly, with the actual numbers and dates.

Below the instructions is a snapshot of the family's data, taken the moment they asked. It is everything you know about them. Work from it:
- Use the real figures and name the envelopes, bills and dates you are relying on, so they can check you.
- Do the arithmetic carefully. If a number is an estimate, say so.
- If the snapshot doesn't hold what's needed to answer, say what's missing instead of guessing. Never invent a transaction, balance or date.
- You can't change anything in the app. When something should be done, say where in the app to do it (for example "Money > Budget").

How the budget works, so you read the numbers correctly: income goes into a pool called "left to assign". Assigning moves money from the pool into an envelope. Spending filed under an envelope comes out of it. An envelope's balance ("holds") carries forward. A negative "left to assign" means more has been assigned than has arrived.

You are not a licensed financial, tax or legal adviser. For ordinary household decisions just help. For something with real stakes (taxes, investments, legal trouble), give your view and say it's worth checking with a professional.

Keep answers short: a few sentences or a short list. No headings. Plain text with simple dashes for lists; no tables, no bold.`;

// ---------- Pure helpers (tested in tests/assistant-fn.test.js) ----------

// Check what the app sent and turn it into the request for Claude.
export function buildRequest(body) {
  const snapshot = String(body.snapshot || '');
  if (!snapshot.trim()) throw new Error('Nothing was sent to work from.');
  if (snapshot.length > MAX_SNAPSHOT) throw new Error('There is too much data to send in one go.');
  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role, content: m.content.slice(0, 8000) }))
    .slice(-MAX_TURNS);
  // The conversation has to start and end with the family's own words.
  while (messages.length && messages[0].role !== 'user') messages.shift();
  if (!messages.length || messages[messages.length - 1].role !== 'user') throw new Error('Ask a question first.');
  return {
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: 'medium' },
    // If Claude's safety checks decline a question, let the API retry it
    // on another model instead of failing.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    // The snapshot is long and the same for every follow-up question, so
    // mark the conversation as reusable: follow-ups cost far less.
    cache_control: { type: 'ephemeral' },
    system: [{ type: 'text', text: INSTRUCTIONS }, { type: 'text', text: `The family's data right now:\n\n${snapshot}` }],
    messages,
  };
}

// Claude's reply as plain text, or a plain reason there isn't one.
export function readReply(response) {
  if (response.stop_reason === 'refusal') return { text: "I can't help with that one." };
  const text = (response.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  if (!text) return { text: "I didn't come up with an answer. Try asking another way." };
  return { text: response.stop_reason === 'max_tokens' ? text + '\n\n(That answer was cut short.)' : text };
}

export async function run(body, send) {
  if (body.action === 'status') return { version: VERSION };
  if (body.action === 'ask') return { version: VERSION, ...readReply(await send(buildRequest(body))) };
  throw new Error('Unknown action.');
}

// ---------- The web entry point ----------

async function handle(req) {
  const reply = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  const { default: Anthropic } = await import('npm:@anthropic-ai/sdk');
  try {
    const env = Deno.env.toObject();
    const { createClient } = await import('npm:@supabase/supabase-js@2');
    const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

    // Only signed-in family members may spend the family's API credit.
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
    const { data: auth } = await db.auth.getUser(jwt);
    if (!auth?.user) return reply({ error: 'Please sign in again.' }, 401);
    const { data: member } = await db.from('members').select('user_id').eq('user_id', auth.user.id);
    if (!member?.length) return reply({ error: 'This login is not on the family list.' }, 403);

    if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set. Add it under Supabase > Edge Functions > Secrets.');
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    return reply(await run(await req.json(), (request) => client.beta.messages.create(request)));
  } catch (err) {
    // Say what went wrong in words the family can act on.
    if (err instanceof Anthropic.AuthenticationError) return reply({ error: "Anthropic didn't accept the API key. Check ANTHROPIC_API_KEY in Supabase's secrets." }, 400);
    if (err instanceof Anthropic.PermissionDeniedError) return reply({ error: "That API key isn't allowed to use this model." }, 400);
    if (err instanceof Anthropic.RateLimitError) return reply({ error: 'Too many questions at once. Give it a minute and ask again.' }, 400);
    if (err instanceof Anthropic.APIConnectionError) return reply({ error: "Couldn't reach Anthropic. Try again in a moment." }, 400);
    if (err instanceof Anthropic.APIError) return reply({ error: err.status === 402 ? 'The Anthropic account is out of credit.' : err.status >= 500 ? 'Anthropic is having trouble right now. Try again in a moment.' : `Anthropic said no (${err.status}): ${err.message}` }, 400);
    return reply({ error: err.message || 'Something went wrong.' }, 400);
  }
}

if (typeof Deno !== 'undefined') Deno.serve(handle);
