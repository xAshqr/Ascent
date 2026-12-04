# Setting up sync

Ascent syncs your study data (flashcards, reviews, sessions, resources, practice, setup, the home page's ticks) between your devices through your own free Supabase project. Every device keeps a full copy, so everything works offline and catches up when it's back online.

## Once

1. Go to [supabase.com](https://supabase.com), sign up (GitHub sign-in is quickest) and click **New project**. Name it `ascent`, pick the region closest to you, and save the database password somewhere (Ascent doesn't need it).
2. When the project is ready, open **SQL Editor**, paste everything from `supabase/schema.sql`, and click **Run**.
3. Open **Authentication → Sign In / Providers → Email** and turn off **Confirm email** (or keep it and click the link Supabase sends you).
4. Open **Project Settings → API Keys** and keep this page open: you need the **Project URL** and the **publishable** key (older projects call it the `anon` `public` key). This key is meant to be inside apps. Your data is protected by your sign-in: each account can only read its own rows.

## On each device

In Ascent: **Study lobby → Setup → Sync across devices**. Paste the project URL and key, type your email and a password.

- First device (the Mac, with your data): **Create account**. Everything is uploaded in the first sync.
- Other devices: **Sign in**. Do this before using the lobby there, so your real data arrives first.

Sync runs a few seconds after Ascent starts, every minute after that, and a few seconds after you change something. **Sync now** runs it right away.

After your account exists, you can turn off **Allow new users to sign up** (Authentication → Sign In / Providers) so nobody else can make one.

## Keeping the free project awake

Free projects pause after about a week with little database activity (your data is kept, and you can resume it from the dashboard). Using Ascent every day is enough. To cover holidays, add two secrets to this GitHub repository (**Settings → Secrets and variables → Actions**): `SUPABASE_URL` and `SUPABASE_KEY` (the publishable key). The `keep-supabase-awake` workflow then pings the database every 3 days.

## Backups

The free plan has no automatic backups. Each device's copy is a backup, and **Setup → Backup → Copy all data** gives you a text copy.

## How it works

`ui/sync-logic.js` splits the study data into small records (one per card, session, resource, review, setting...). Each device sends the records it changed and fetches the ones other devices changed. If the same record changed on two devices, the later edit wins; different records never overwrite each other. On a device's first sync, the server's copy wins wherever the two differ. `tests/sync.test.js` checks all of this against a pretend server.

## Updating the schema

`schema.sql` is safe to run again: it only adds what's missing and replaces the functions. Run it again after an update that changes it (December 2026: `server_now`, so devices with a wrong clock don't win or lose every conflict). Until you do, sync keeps working as before.
