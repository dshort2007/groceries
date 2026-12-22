-- One-time setup for the kitchen display: a login that can show the family
-- board (calendar, meals, to-dos, grocery list) and nothing else.
-- Paste into the Supabase SQL Editor and Run. Needs setup-finance.sql first.
-- BEFORE running: create the display's login under Authentication > Users
-- ("Add user"), and put its email in the last statement.

-- Logins that may only see the board. They are deliberately NOT in the
-- "members" table, so everything that checks for a family member (the
-- budget, the bank connection, the assistant, documents) refuses them.
create table public.viewers (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.viewers enable row level security;
create policy "See only your own viewer entry"
  on public.viewers for select to authenticated
  using ((select auth.uid()) = user_id);
grant select on public.viewers to authenticated, service_role;

-- What a display login can read: to-dos, planned meals, saved meals, the
-- grocery list, and the one setting that says which meals are planned.
-- No money, no documents, no passwords, no calendar links.
create policy "Display can read the family board"
  on public.records for select to authenticated
  using (
    exists (select 1 from public.viewers where user_id = (select auth.uid()))
    and (kind in ('task', 'dinner', 'meal', 'gitem') or id = '00000000-0000-4000-8000-000000000011')
  );

-- What it can change: tick off a to-do, and tick or add a grocery item.
create policy "Display can add to-dos and groceries"
  on public.records for insert to authenticated
  with check (
    exists (select 1 from public.viewers where user_id = (select auth.uid()))
    and kind in ('task', 'gitem')
  );
create policy "Display can tick to-dos and groceries"
  on public.records for update to authenticated
  using (
    exists (select 1 from public.viewers where user_id = (select auth.uid()))
    and kind in ('task', 'gitem')
  )
  with check (
    exists (select 1 from public.viewers where user_id = (select auth.uid()))
    and kind in ('task', 'gitem')
  );

-- Add the display's login. Replace the email, keeping the quotes.
insert into public.viewers (user_id)
  select id from auth.users
  where email in ('kitchen@example.com');
