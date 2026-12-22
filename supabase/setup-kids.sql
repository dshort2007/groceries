-- Setup for kids' logins: each sees their day, the to-do list, the family
-- calendar and their allowance, and nothing about money.
-- Paste into the Supabase SQL Editor and Run. Needs setup-finance.sql first.
-- Safe to run again, and fine whether or not setup-display.sql has been run.
-- BEFORE running: create each kid's login under Authentication > Users
-- ("Add user"), then fill in the last statement: one line per kid, with
-- their login's email and their name exactly as it's written in "Who" on
-- the To do page.

-- Logins that are limited. They are deliberately NOT in the "members"
-- table, so everything that checks for a family member (the budget, the
-- bank connection, the assistant, documents, passwords) refuses them.
-- A row with a name is a kid's login; one without is the kitchen display.
create table if not exists public.viewers (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.viewers add column if not exists name text;
alter table public.viewers enable row level security;
drop policy if exists "See only your own viewer entry" on public.viewers;
create policy "See only your own viewer entry"
  on public.viewers for select to authenticated
  using ((select auth.uid()) = user_id);
grant select on public.viewers to authenticated, service_role;

-- What a limited login can read: to-dos, planned meals, saved meals, the
-- grocery list, allowance earned and paid, and the one setting that says
-- which meals are planned. No money, documents, passwords or calendar links.
drop policy if exists "Display can read the family board" on public.records;
create policy "Display can read the family board"
  on public.records for select to authenticated
  using (
    exists (select 1 from public.viewers where user_id = (select auth.uid()))
    and (kind in ('task', 'dinner', 'meal', 'gitem', 'earn', 'payout') or id = '00000000-0000-4000-8000-000000000011')
  );

-- What it can add: a to-do, a grocery item, and a chore it has ticked off,
-- which waits as "pending" until a parent approves it.
drop policy if exists "Display can add to-dos and groceries" on public.records;
create policy "Display can add to-dos and groceries"
  on public.records for insert to authenticated
  with check (
    exists (select 1 from public.viewers where user_id = (select auth.uid()))
    and (kind in ('task', 'gitem') or (kind = 'earn' and data->>'status' = 'pending'))
  );

-- What it can change: to-dos and grocery items. Never an allowance record.
drop policy if exists "Display can tick to-dos and groceries" on public.records;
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

-- Add each kid's login. Replace the emails and names, keeping the quotes.
-- One line per kid; delete the second line if there's only one.
insert into public.viewers (user_id, name)
  select u.id, k.name
  from (values
    ('kid1@example.com', 'Name1'),
    ('kid2@example.com', 'Name2')
  ) as k (email, name)
  join auth.users u on u.email = k.email
  on conflict (user_id) do update set name = excluded.name;
