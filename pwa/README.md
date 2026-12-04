# Ascent on the iPhone

A web app for quick revision on the go, not a browser. Five tabs:

- **Today**: minutes studied against your daily goal, the top 3 tasks, today's plan (same rules as the Mac home page) and what's due in the next 7 days, with ticks.
- **Review**: your flashcards with the same FSRS scheduler as the Mac, undo, and "this card is wrong".
- **Practice**: the question bank one question at a time: answer, tick the marks you earned, next.
- **Blurt**: pick a topic, write everything you remember one idea per line against the clock, then check it against the key points and turn what you missed into flashcards.
- **Focus**: a study timer; the minutes count as proof for today's plan (a block ticks itself at two thirds of its minutes).

Everything is the same data as the Mac, through sync (`supabase/README.md`). The phone keeps a full copy, so it works offline.

## Deadlines

The phone can't download ManageBac or Classroom calendars itself. Once sync is set up, Ascent on the Mac copies the next five weeks of deadlines into the synced data (`ui/calendar-share.js`), without the private feed links. Ticks on the phone are copied back to the Mac.

## Setting it up

1. Once: on GitHub, **Settings → Pages → Build and deployment → Source: GitHub Actions**. The `deploy-pwa` workflow publishes the app on every push that changes it; its address is shown in **Settings → Pages** (like `https://<you>.github.io/Ascent/`). The page only contains the app's code, never your data or keys.
2. On the iPhone, open that address in **Safari**, tap **Share → Add to Home Screen**.
3. Open Ascent from the Home Screen and sign in with the same Supabase URL, key, email and password as on the Mac.

Updates arrive by themselves: the app fetches its newest version whenever it's opened online.

## Keeping the code private

GitHub Pages only serves public repos on a free account, so the app is published from a separate public repo, `ascent-app`, that holds nothing but the built app (no history, no tests, no data). The main `Ascent` repo can then be private.

1. On GitHub, create a new **public** repository named `ascent-app`, with no README.
2. Make a token that can only write to it: **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**. Repository access: **Only select repositories → ascent-app**. Permissions: **Contents: Read and write**. Copy the token.
3. In the **Ascent** repo: **Settings → Secrets and variables → Actions → New repository secret**, name `APP_REPO_TOKEN`, paste the token.
4. **Actions → deploy-pwa → Run workflow.** When it's green, open `ascent-app` → **Settings → Pages → Source: Deploy from a branch → main / (root)**.
5. The app is now at `https://xashqr.github.io/ascent-app/`. On the iPhone, delete the old Home Screen icon, open the new address in Safari, **Add to Home Screen** and sign in again. Your data comes back through sync.
6. Push anything (or run the **windows** workflow) so the Windows installer lands on `ascent-app`'s releases too.
7. Then make **Ascent** private: **Settings → General → Danger Zone → Change visibility → Private**. Sync isn't affected (it talks to Supabase, not GitHub). The Mac's Update button runs `git pull`, so the Mac needs to stay signed in to GitHub; if Update ever fails with an authentication error, run `git pull` once in Terminal and sign in.

## Trying it on the Mac

```
sh pwa/build.sh
python3 -m http.server -d _site 8000
```

Then open http://localhost:8000.
