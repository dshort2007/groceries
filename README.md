# DCHome Hub

A private budgeting app for one household: a weekly envelope budget,
transactions, a debt payoff planner, and a grocery price planner.

## What it does

- **Home**: where things stand today (cash, money left to assign, bills
  due, debt), a list of loose ends that each link to where you fix them,
  this month's spending against plan, and a few observations.
- **Budget**: zero-based envelope budgeting, by the week (starting Friday)
  or by the month; a switch on the page chooses, for the whole family.
  Income goes into "Left to assign"; you assign it to envelopes until that
  reaches $0. Unspent money stays in its envelope and carries forward. Groups
  collapse to a one-line total, and envelopes with nothing going on are
  tucked away until you ask for them.
  When a paycheck lands, **Fund this paycheck** suggests an amount for each
  envelope: bills are set aside a little each payday so the money is there
  when they come due, and one button assigns the lot. Whatever is left gets
  a few ideas (extra toward debt, a savings goal, a subscription that went up).
- **Transactions**: add spending by hand or import a bank's CSV file. The app
  remembers which envelope each payee goes in, and re-importing a file skips
  rows it already has. One purchase can be split across several envelopes.
  Accounts show a running balance you can check against the bank.
- **Bills**: what's due this week and in the next 30 days, which account it
  comes from, and whether its envelope has enough in it. Marking a bill paid
  records the transaction and moves it to its next due date. A **By paycheck**
  view lines bills up against paydays and shows what each paycheck has left. Bills whose
  amount changes (utilities) take this month's amount right on the row and
  estimate the next one from recent payments. When a matching payment shows
  up among your transactions, the bill offers to mark itself paid. Payments that
  look like bills you haven't set up are offered with one tap to add them:
  regular ones, and a first charge from a utility, landlord, lender or insurer.
- **Debts**: total owed and the estimated debt-free date, a choice between
  paying smallest-balance-first (snowball) and highest-rate-first
  (avalanche), and the debts listed in the order that plan pays them off.
  Each shows its next bill, flags a bill below the minimum, and comes down
  as payments are recorded from its envelope.
- **Groceries**: a shared grocery list with prices at each store.
  Compares what you'd actually pay (and the price per unit), handles name
  brand versus store brand, remembers how prices have moved, finds the
  cheapest plan across stores, and turns it into a checklist for shopping.
  Kroger-family stores can look prices up automatically.
- **Meals**: a week of dinners and who's cooking, with breakfast and
  lunch if you switch them on. Each meal remembers what it needs from the
  store, with amounts ("2 lb ground beef"), and anything not already on the
  grocery list can be added to it in one tap. Tonight's dinner shows on the
  Home page.
- **To do**: the family's to-do list. One-off jobs, chores that come
  round every week, and upkeep like the air filter or an oil change, each
  with an optional person, date and list. Ticking off something that
  repeats moves it to its next date. What's due today shows on the Home page.
- **Ask**: put a question to an AI assistant about your own numbers
  ("can we afford new tires this month?"). It reads a summary of where
  things stand and answers in plain words. It can't change anything.
- **More > Calendar**: everyone's calendars on one page, a week at a time,
  with the hub's own dates (bills, paydays, to-dos, dinner) alongside. It
  reads Apple, Outlook and Google calendars; events are still added in
  those apps. Today's events show on the Home page.
- **More > Documents**: a private place for insurance cards, school forms,
  the car registration and the like. Each can have a category, a person
  and an expiry date; anything expired or about to shows on the Home page.
- **More > Passwords**: the family's logins behind one passphrase. Entries
  are encrypted on the device before they're saved, so they can't be read
  on Supabase, in a backup, or by the assistant. There is no reset: a
  forgotten passphrase means the entries can't be opened.
- **More > Reports**: income against spending by month and by year, where
  the money went compared with usual, the biggest payees, bills that don't
  come every month, and net worth over time.
- **More > Backup**: download everything as a file, export transactions as
  a spreadsheet, and restore from a backup.
- **More > Side business**: log each job and see how it divides between the
  business, family savings and personal pay, by percentages you set.

On a phone there are seven tabs along the bottom: Home, Money (Budget,
Transactions, Bills and Debts), Groceries, Meals, To do, Ask and More. On a wide
screen (an iPad on its side, or a computer) they become a sidebar that lists
every page, and the Home page spreads into two columns.

Each family member signs in with their own login. Changes sync between
devices within about 15 seconds, and each envelope, transaction or debt syncs
on its own, so two people can work at the same time.

## One-time Supabase setup

1. Create a login for each person under **Authentication > Users > Add user**
   (leave **Auto Confirm User** ticked).
2. Open `supabase/setup-finance.sql`, put those emails in the last statement,
   paste the whole thing into the **SQL Editor**, and Run.

Only logins listed in that last statement can see or change anything.
`supabase/setup.sql` is the setup for the earlier grocery-only version.

## Automatic bank connections (optional)

The app can pull transactions from your banks through Plaid. Plaid's secret
key and the tokens that unlock each bank are kept on Supabase's servers, in a
small server-side program (`supabase/functions/plaid/index.ts`) and a locked
table that no browser can read.

1. **Plaid dashboard**: copy your client ID and your Sandbox and Production
   secrets. Add this app's address (ending in `/`) to the allowed redirect
   URIs.
2. **Supabase SQL Editor**: run `supabase/setup-plaid.sql`.
3. **Supabase > Edge Functions > Secrets**: add `PLAID_CLIENT_ID`,
   `PLAID_SECRET` and `PLAID_ENV` (`sandbox` to test with Plaid's fake bank,
   `production` for real banks).
4. **Supabase > Edge Functions**: create a function named `plaid`, paste in
   the contents of `supabase/functions/plaid/index.ts`, and deploy. Turn off
   the "Verify JWT" option: the function does its own, stricter check (signed
   in *and* on the family list).

Then use **Transactions > Bank connections** in the app.

## Kroger prices (optional)

1. Create an app at developer.kroger.com with the **Product** API, and copy
   its client ID and client secret.
2. **Supabase > Edge Functions > Secrets**: add `KROGER_CLIENT_ID` and
   `KROGER_CLIENT_SECRET`.
3. **Supabase > Edge Functions**: create a function named `kroger`, paste in
   `supabase/functions/kroger/index.ts`, turn off "Verify JWT", and deploy.
4. In the app: **Groceries > Stores**, open your Kroger store, and use
   "Look up prices from Kroger" to pick the location.

## Family calendar (optional)

The Calendar page reads each calendar through the private link its own app
gives out (an "iCal" or ".ics" link). Anyone holding a link can read that
calendar, so treat them like passwords. They're stored with the rest of the
family's data, never in this repository.

1. **Supabase > Edge Functions**: create a function named `calendar`, paste
   in `supabase/functions/calendar/index.ts`, turn off "Verify JWT", and
   deploy. It needs no secrets. (It uses the permissions granted by
   `supabase/setup-plaid.sql`; run that first if you never set up banks.)
2. Get a link for each calendar:
   - **Apple**: in the Calendar app, tap the "i" beside the calendar, turn
     on Public Calendar, then Share Link.
   - **Outlook (Microsoft 365)**: in Outlook on the web, Settings > Calendar
     > Shared calendars > Publish a calendar, and copy the ICS link.
   - **Google**: in Google Calendar on a computer, Settings > the calendar >
     Integrate calendar, and copy the "Secret address in iCal format".
3. In the app: **More > Calendar > Connect a calendar**, and paste the link.

### An event that shouldn't be there

Tap an event's title on the Calendar page to see how it's written in the
calendar it came from. **Hide from the hub** hides it (every date, if it
repeats) without touching the calendar; it's listed under Calendars with
**Show again**. For a display-only login to hide it too, redeploy the
`calendar` function.

## Documents (optional)

Files are kept in a private storage folder on Supabase that only the
family's logins can open. Supabase's free plan includes 1 GB of file storage.

1. **Supabase SQL Editor**: run `supabase/setup-documents.sql`. It creates
   the folder and the rules that keep it private.
2. In the app: **More > Documents**, and add a photo, scan or PDF.

The Backup file lists the documents but doesn't contain the files.

## Assistant (optional)

The Ask page sends your question, with a summary of the family's data, to
Anthropic's Claude and shows the answer. Two things to know first:

- **It costs money per question**, billed to your own Anthropic account:
  typically a few cents each. Set a monthly spend limit in the Anthropic
  Console so it can never surprise you.
- **The summary leaves Supabase**: account balances, envelopes, bills,
  debts, the last 60 days of transactions, to-dos, meals, calendar events
  and document names go to Anthropic to be answered. Files and calendar
  links are never sent. The Ask page shows exactly what's sent, and
  `js/assistant.js` is where it's decided. Anthropic keeps API requests
  for a limited time (about 30 days); its privacy terms say how they're used.

1. Create an account at console.anthropic.com, add a little credit, set a
   spend limit, and create an API key.
2. **Supabase > Edge Functions > Secrets**: add `ANTHROPIC_API_KEY`.
3. **Supabase > Edge Functions**: create a function named `assistant`, paste
   in `supabase/functions/assistant/index.ts`, turn off "Verify JWT", and
   deploy.
4. In the app: the **Ask** tab.

### Family notifications

If notifications are set up (see Notifications below), redeploy the `notify` function
with the current `supabase/functions/notify/index.ts` to add:

- to the morning summary: today's to-dos, dinner, chores waiting for
  approval, and documents expiring within a week;
- an alert when a kid ticks off a chore that pays;
- an end-of-day summary at 8pm (the time can be changed): what got done,
  what's still open, what was spent, and what tomorrow holds.

Each can be switched off under **More > Alerts**. Notifications go to the
parents' devices; a kid's login can't subscribe.

## Kids' logins and allowance (optional)

A kid's login shows their day (calendar, dinner, their to-dos, the grocery
list), the To do and Calendar pages, and what allowance they've earned.
The database refuses it everything else: no budget, bank, documents,
passwords or assistant.

1. **Supabase > Authentication > Users > Add user**: a login for each kid.
2. **Supabase SQL Editor**: in the last statement of
   `supabase/setup-kids.sql`, put each login's email and the kid's name,
   spelled the way it is in "Who" on the To do page. Run it.
3. If you use the family calendar, redeploy the `calendar` function.

**Chores that pay.** On the To do page, edit a to-do, give it to someone
and fill in "Pays". When a kid (or the kitchen display) ticks it off, it
waits under **More > Allowance** for a parent to approve. A parent ticking
it counts as approved. The Allowance page shows what each kid is owed and
has a "Mark paid" button. It only keeps count; it doesn't move money in
the budget.

A kid's login can see what siblings have earned if they go looking in the
data, since the rule is "limited logins can read allowance records".

## Kitchen display (optional)

A board for a tablet on the wall or counter: the next few days on the
calendar, this week's dinners, to-dos and the grocery list. No money, no
documents, no passwords. To-dos and groceries can be ticked off from it.

Any family login can see it by adding `?display` to the app's address. For
a screen that's left on, give it a login of its own that can reach nothing
else:

1. **Supabase > Authentication > Users > Add user**: create a login for the
   display, with its own email and password.
2. **Supabase SQL Editor**: put that email in the last statement of
   `supabase/setup-display.sql` and run it.
3. If you use the family calendar, redeploy the `calendar` function with
   the current `supabase/functions/calendar/index.ts`.
4. On the display, open the app and sign in with that login. It goes
   straight to the board.

The database enforces the limit, not just the screen: that login can only
read to-dos, meals and the grocery list, and can only change to-dos and
grocery items.

## Prices from a cart screenshot

The grocery list can take prices from a screenshot of an online cart without
any setup: under **Groceries > List**, "Add prices from a cart
screenshot" copies instructions to give a chatbot you already use (ChatGPT,
Claude...) along with the screenshot, and reads the reply you paste back.

## Notifications (optional)

Sends alerts as things happen (money arriving, large purchases, new
transactions to file, an envelope going over, an account running low) and a
summary each morning. The family chooses which under More > Alerts. On an iPhone or iPad the app must be added to the home
screen first (Share > Add to Home Screen).

1. **Supabase > Edge Functions**: create a function named `notify`, paste in
   `supabase/functions/notify/index.ts`, turn off "Verify JWT", and deploy.
2. **Supabase SQL Editor**: run `supabase/setup-notify.sql`. It creates a
   locked table for the notification keys and a daily timer.
3. In the app on each device: **More > Alerts > Turn on notifications**, then
   **Send a test**.

## Privacy

This repository is public, and that's fine: it holds only the app's code. All
financial data lives in the Supabase database behind the sign-in. Never commit
a spreadsheet, bank file, setup file or secret key to this repository.

## Running it on your own computer

    npm start        then open http://localhost:8000
    npm test         checks the budgeting and price math

## Where things are

| File | What it's for |
|---|---|
| `index.html`, `styles.css` | The page and how it looks |
| `sw.js` | Makes browsers pick up a newly published version on the next reload |
| `js/app.js` | Sign-in, the tabs, redrawing the screen |
| `js/views/` | One file per tab, plus `shared.js` for pickers they share |
| `js/money.js` | Budget math, debt payoff math, reading bank files |
| `js/optimizer.js` | Grocery best-plan math |
| `js/db.js` | Storing data and syncing it with Supabase |
| `js/config.js` | Which Supabase project to use |
| `js/vendor/supabase.js` | Supabase's own library, copied in unchanged |
| `supabase/` | Database setup scripts, and the server-side bank function |
| `tests/` | Automatic checks for the math |

## Not built yet

- Adding interest to debt balances automatically
- Reports (spending over time)
