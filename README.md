# Milk Card

A small offline-first PWA for logging your household's daily milk — morning and
evening litres — and watching the monthly bill total itself up, replacing a manual
spreadsheet.

## Features

- **Profiles** — each family member creates a profile with a name + PIN. Logging
  in on any device with the same name + PIN opens that profile's own data, so
  you and your mom can each check milk from your own phones.
- **Today** — log morning/evening litres; today's total, cost, and the running
  month total are calculated instantly.
- **History** — browse past months in a table, same shape as the old spreadsheet,
  with a month total row.
- **Settings** — edit the rate per litre. A rate change only applies **from today
  onward** — every past day keeps the rate that was active when it was logged, so
  old totals never shift. A rate history list shows when prices changed.
- **History is a live sheet** — every day of the month is a row, AM/PM are
  editable inline, and Total/Cost update as soon as you move off the field.
  Clearing both AM and PM on a row deletes that day's entry.
- **Import from Excel** — Settings → Import from Excel. Upload a sheet shaped
  like the original spreadsheet (a Date/Day column, a Morning (L) column, an
  Evening (L) column — header wording is matched loosely, case-insensitive).
  Since such sheets usually only list the day number, pick the month it
  belongs to first. The rate isn't imported; check it under Rate per litre
  after importing.
- **Backup** — export a profile's data as a `.json` file any time.
- **Installable** — has a manifest + service worker, so it can be added to a
  phone's home screen like a regular app. (Logging in and saving entries needs
  a live connection, since data lives in Supabase now — only the app shell
  itself is cached for offline use.)

## Data — Supabase setup

1. **Run the schema.** In your Supabase project: SQL Editor → New query → paste
   the contents of `supabase/schema.sql` → Run. This creates `profiles`,
   `entries`, `rate_history`, the login/signup functions, and Row Level
   Security policies. You don't need the `postgres://` connection string for
   this — the SQL Editor handles it.
2. **Get your API keys.** Project Settings → API:
   - **Project URL**
   - **anon / publishable key**

   Put both into `js/config.js`. These are safe to commit — they're meant to be
   public in frontend code. **Never** put the database password or the
   `service_role` key in this file or anywhere in the repo.
3. That's it — `js/storage.js` and `js/auth.js` already call Supabase using
   that config.

**Security model, in plain terms:** PINs are hashed (never stored in plain
text) and checked inside a Postgres function, so the PIN itself never leaves
the database. However, `entries` and `rate_history` are open to anyone holding
the public anon key, scoped only by whichever `profile_id` the app sends —
there's no cryptographic wall between profiles at the database level. That's a
reasonable trade-off for a household tool with nothing sensitive in it; it is
not bank-grade security. If you ever want that, the next step is wiring up
real Supabase Auth per profile and tightening the RLS policies in
`supabase/schema.sql` to check `auth.uid()`.

## Running locally

No build step — it's plain HTML/CSS/JS.

```bash
# any static server works, e.g.:
npx serve .
# or
python3 -m http.server 8000
```

Then open the printed local URL. (Opening `index.html` directly as a `file://`
URL also works, except the service worker won't register — that needs `http(s)`.)

## Deploying

**GitHub Pages**
1. Push this folder to a GitHub repo.
2. Repo Settings → Pages → Deploy from branch → pick `main` and `/ (root)`.
3. Your app is live at `https://<username>.github.io/<repo>/`.

**Vercel**
1. Import the repo at vercel.com/new.
2. No framework preset needed — it's a static site, leave build command empty.

## Installing on a phone (no app store needed)

- **Android (Chrome):** open the deployed link → menu (⋮) → "Add to Home screen".
- **iPhone (Safari):** open the deployed link → Share icon → "Add to Home Screen".

It then behaves like a regular app icon and opens full-screen.

## Project structure

```
milklog/
├── index.html            # auth screen + app shell: Today / History / Settings
├── manifest.json         # PWA metadata (name, icons, theme color)
├── service-worker.js     # offline caching of the app shell
├── supabase/
│   └── schema.sql        # tables, login/signup functions, RLS policies
├── css/
│   └── styles.css
├── js/
│   ├── config.js         # your Supabase URL + anon key (safe to commit)
│   ├── supabaseClient.js # creates the shared Supabase client
│   ├── auth.js           # login, create-profile, session handling
│   ├── storage.js        # all data access — scoped to the signed-in profile
│   ├── calculations.js   # pure functions: totals, cost, rate-by-date
│   └── app.js            # DOM wiring
└── icons/
    ├── icon.svg
    ├── icon-192.png
    └── icon-512.png
```

## Notes on the rate logic

The rate isn't stored per day — it's a small history list like:

```json
{ "rateHistory": [{ "date": "2026-01-01", "rate": 60 }, { "date": "2027-02-01", "rate": 65 }] }
```

Each day's cost is computed by finding the most recent rate whose date is on or
before that day. This keeps history accurate automatically without ever having
to bulk-edit old rows when the price changes.

## Offline queue & cross-device sync (v2)

- **Offline queue** works automatically with zero setup: if you log, edit, or
  delete entries while offline, Milk Card saves them locally and replays them
  to Supabase automatically the moment you're back online.
- **Cross-device sync for notes, defaults & Paid/Unpaid status:** re-run
  `supabase/schema.sql` in the Supabase SQL Editor. It safely adds
  `profile_prefs`, `monthly_payments`, `entry_notes`, and `push_subscriptions`
  without modifying any existing data. Until you run it, the app continues
  storing those in `localStorage` with zero errors.

## True background push notifications (optional)

Daily reminders work in-app and via browser notifications automatically. To
receive alerts even when the browser/app is completely closed:

1. **Generate VAPID keys** (run once locally):
   ```bash
   npx web-push generate-vapid-keys
   ```
2. **Paste the Public Key** into `VAPID_PUBLIC_KEY` in `js/config.js` and push
   to GitHub (Vercel redeploys automatically).
3. **Deploy the Edge Function** (`supabase/functions/send-daily-reminders/`):
   ```bash
   supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:you@example.com
   supabase functions deploy send-daily-reminders
   ```
4. **Schedule it hourly** in Supabase Dashboard → Edge Functions / Cron (or
   `pg_cron`) to call `send-daily-reminders` once every hour. It checks each
   profile's chosen `reminder_time` and timezone, skips days that already have
   an entry, and sends the push notification.
