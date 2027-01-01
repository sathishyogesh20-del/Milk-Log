-- Milk Card — Supabase schema
-- Run this once in: Supabase Dashboard → SQL Editor → New query → paste → Run.
-- (No need for the direct postgres:// connection string for this step.)

create extension if not exists pgcrypto;

-- ---------- Tables ----------

create table if not exists profiles (
  id          uuid primary key default gen_random_uuid(),
  name        text unique not null,
  pin_hash    text not null,
  created_at  timestamptz not null default now()
);

create table if not exists entries (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references profiles(id) on delete cascade,
  entry_date  date not null,
  morning     numeric(6,2) not null default 0,
  evening     numeric(6,2) not null default 0,
  updated_at  timestamptz not null default now(),
  unique (profile_id, entry_date)
);

create table if not exists rate_history (
  id            uuid primary key default gen_random_uuid(),
  profile_id    uuid not null references profiles(id) on delete cascade,
  effective_date date not null,
  rate          numeric(6,2) not null,
  created_at    timestamptz not null default now(),
  unique (profile_id, effective_date)
);

-- ---------- Login / signup (PINs are hashed, never stored as plain text) ----------

create or replace function create_profile(p_name text, p_pin text)
returns uuid
language plpgsql
security definer
as $$
declare
  new_id uuid;
begin
  if length(p_pin) < 4 then
    raise exception 'PIN must be at least 4 digits';
  end if;

  insert into profiles (name, pin_hash)
  values (trim(p_name), crypt(p_pin, gen_salt('bf')))
  returning id into new_id;

  insert into rate_history (profile_id, effective_date, rate)
  values (new_id, current_date, 60);

  return new_id;
end;
$$;

create or replace function verify_login(p_name text, p_pin text)
returns uuid
language plpgsql
security definer
as $$
declare
  found_id uuid;
  found_hash text;
begin
  select id, pin_hash into found_id, found_hash
  from profiles where name = trim(p_name);

  if found_id is null or crypt(p_pin, found_hash) <> found_hash then
    raise exception 'Incorrect name or PIN';
  end if;

  return found_id;
end;
$$;

-- ---------- Row Level Security ----------
-- The anon key is public by design (it's meant to ship in frontend code) — RLS is
-- what decides what it's allowed to touch. `profiles` itself is never directly
-- readable/writable by it; all access goes through the two functions above, which
-- run with elevated rights (security definer) and never leak pin_hash.
--
-- `entries` and `rate_history` are kept open to the anon key here, scoped only by
-- whichever profile_id the app sends. That means the PIN gates *who can log in*
-- in the app's UI, but doesn't cryptographically wall off one profile's milk data
-- from another at the database level — fine for a household tool, but know that's
-- the model. Tightening it further means adding real Supabase Auth per profile.

alter table profiles enable row level security;
alter table entries enable row level security;
alter table rate_history enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'entries' and policyname = 'entries: anon can read/write') then
    create policy "entries: anon can read/write" on entries
      for all using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where tablename = 'rate_history' and policyname = 'rate_history: anon can read/write') then
    create policy "rate_history: anon can read/write" on rate_history
      for all using (true) with check (true);
  end if;
end $$;

-- profiles has no policies, so even the anon key can't select/insert/update it
-- directly — the two functions above (security definer) are the only way in.

-- ---------- Optional v2 tables: Cross-device sync & Web Push ----------
-- Re-running this file in Supabase SQL Editor safely adds these tables without
-- touching any existing profiles, entries, or rate_history rows.

create table if not exists profile_prefs (
  profile_id       uuid primary key references profiles(id) on delete cascade,
  default_morning  numeric(6,2) not null default 1,
  default_evening  numeric(6,2) not null default 0.5,
  milkman_name     text not null default '',
  milkman_phone    text not null default '',
  theme            text not null default 'system',
  reminder_enabled boolean not null default false,
  reminder_time    text not null default '20:00',
  timezone         text not null default 'Asia/Kolkata',
  updated_at       timestamptz not null default now()
);

create table if not exists monthly_payments (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references profiles(id) on delete cascade,
  year_month  text not null, -- e.g. '2027-01'
  paid        boolean not null default false,
  paid_on     date,
  updated_at  timestamptz not null default now(),
  unique (profile_id, year_month)
);

create table if not exists entry_notes (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references profiles(id) on delete cascade,
  entry_date  date not null,
  note        text not null default '',
  updated_at  timestamptz not null default now(),
  unique (profile_id, entry_date)
);

create table if not exists push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references profiles(id) on delete cascade,
  endpoint    text not null,
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now(),
  unique (profile_id, endpoint)
);

alter table profile_prefs enable row level security;
alter table monthly_payments enable row level security;
alter table entry_notes enable row level security;
alter table push_subscriptions enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'profile_prefs' and policyname = 'profile_prefs: anon can read/write') then
    create policy "profile_prefs: anon can read/write" on profile_prefs for all using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where tablename = 'monthly_payments' and policyname = 'monthly_payments: anon can read/write') then
    create policy "monthly_payments: anon can read/write" on monthly_payments for all using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where tablename = 'entry_notes' and policyname = 'entry_notes: anon can read/write') then
    create policy "entry_notes: anon can read/write" on entry_notes for all using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where tablename = 'push_subscriptions' and policyname = 'push_subscriptions: anon can read/write') then
    create policy "push_subscriptions: anon can read/write" on push_subscriptions for all using (true) with check (true);
  end if;
end $$;
