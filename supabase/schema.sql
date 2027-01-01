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

create policy "entries: anon can read/write" on entries
  for all using (true) with check (true);

create policy "rate_history: anon can read/write" on rate_history
  for all using (true) with check (true);

-- profiles has no policies, so even the anon key can't select/insert/update it
-- directly — the two functions above (security definer) are the only way in.
