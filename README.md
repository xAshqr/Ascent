# Ascent

A personal study browser. Phase 1: the browser shell (tabs, address bar, bookmarks, history, Safari-style shortcuts) plus a start page that tests the things school needs.

## Install as a Mac app

```
cd ~/Projects/ascent
git pull
npm install
npm run install-app
```

Builds Ascent.app and copies it to Applications. Run this again after each update.

**Updates:** a few seconds after Ascent starts (and every 6 hours), it checks GitHub for changes newer than the build you're running. If there are, an **Update (N)** button appears in the toolbar; hover it to see what's new. Clicking it runs `git pull && npm run install-app` in the background (log in `update.log` in the data folder), then the button turns into **Restart to update**.

## Install on Windows

Every push to `main` builds a Windows installer (`.github/workflows/windows.yml`) and puts it on the windows release of [ascent-app](https://github.com/xAshqr/ascent-app/releases/tag/windows) once the code is private (`pwa/README.md`, "Keeping the code private"), or of this repo before that. On the PC, download `Ascent_0.1.0_x64-setup.exe` there and run it. It installs for your user, no admin needed. For a newer version, download and run the installer again (the Update button is Mac-only for now).

To bring your Study lobby across, turn on sync on both devices (Study lobby → Setup → Sync across devices). Plan blocks ticked off on the Mac then count for the gate on the PC too.

## The gate

Games stay closed until today's plan is done. While any block of today's plan (on the home page and in the Study lobby) is left, Ascent closes these apps as soon as they open, and blocks their sites in every workspace:

- Riot Games: League, Valorant, Runeterra and the Riot Client (Vanguard keeps running)
- Minecraft, Lunar Client and other Minecraft launchers, including Minecraft running on Java
- Discord, the app and discord.com
- Roblox, the player and roblox.com (Studio isn't blocked)
- Other browsers: Edge, Chrome, Firefox, Opera, Brave, Vivaldi

Steam, Wallpaper Engine and Spotifast aren't touched. Plan blocks tick themselves from the work you actually did today, not a checkbox: Focus timer minutes, practice questions (4 min each), blurts and Feynman explanations (10 min each), logged sessions and flashcard reviews, adding up to two thirds of the block's time. Studying a different subject than planned counts too, but planned flashcards have to be done (20 reviews, or nothing left to review). For work away from Ascent (a past paper on paper, reading), run the Focus timer: the **Timer** button on each block. The first plan shown each day is the one that counts, so it can't be swapped for an easier one.

**Bedtime** (optional, off until you set a time on the gate page): on school nights, meaning the next day isn't a free day, games close from that time until 05:00, even with the plan done. Friday and Saturday nights (before a free day) are left alone. An earlier bedtime applies at once; a later one, or none, waits 24 hours like every other loosening.

- **Rules** are on the Gate page (`gate.html`; the lock link next to Today's plan). Blocking more or removing a free day applies at once. Blocking less, adding a free day (three at most; Thursday and the weekend to start with) or turning the gate off waits 24 hours.
- **Locks from 15:00** each day (change it on the Gate page). Before then everything's open, so school mornings and a game that runs past midnight aren't touched. An earlier time applies at once; a later one waits 24 hours.
- **Emergency unlock:** stay on the Gate page for 15 minutes without switching away, then type the sentence by hand (no pasting). It opens everything for the rest of the day and is counted.
- **On Windows** the gate is on by default. Ascent starts when you log in, straight into the Study lobby, and while games are locked it can't be closed (the window minimises instead). If it's ended in Task Manager, a small watchdog opens it again. Opening Ascent a second time brings the running one to the front.
- **On the Mac** the gate starts off; turn it on from the Gate page.

Settings are in `gate.json` in the data folder.

## Develop

`npm run dev` runs it from Terminal with live reload and log output.

## Shortcuts

| Keys | Action |
| --- | --- |
| ⌘T | New tab |
| ⇧⌘N | New private tab (no history, cookies kept in that tab only) |
| ⌘W | Close tab |
| ⌘L | Address bar |
| ⌘R | Reload |
| ⌘[ / ⌘] | Back / forward |
| ⌘D | Bookmark page |
| ⌘Y | History and bookmarks |
| ⌥⌘L | Downloads |
| ⌘1–9 | Jump to tab (⌘9 = last) |
| ⌘P | Print |
| ⌘F / ⌘G / ⇧⌘G | Find in page, next, previous |
| ⌘⇧T | Reopen last closed tab |
| ⌥⌘S | Split view with the previous tab |
| ⌥⌘V | Vertical tabs on/off |
| ⇧⌘L | Side panel on/off |
| ⇧⌘D | Add this page to the sidebar |
| ⇧⌘H | Study lobby |
| ⇧⌘S | Save this page to Study resources |

**Study lobby** (⇧⌘H, or the card on the home page): your subjects drawn as a ridge, each peak as high as its grade, today's top 3 tasks (deadlines in the next 48 hours come first), weekly targets, and what's due in the next 7 days. **Resources** holds past papers, mark schemes, notes and videos per subject and topic, with your best score on each paper. Resources sort themselves: Classroom files and links (from the Classroom script) and any Google Doc, Sheet, Slides, Drive file or PDF you open in the Study workspace are filed by subject and IB syllabus topic (keyword lists in `ui/syllabus.js`). Anything Ascent isn't sure about waits under "To sort" with its best guess filled in; corrections teach it which class is which subject (Setup → Your classes). ⇧⌘S saves any other page. The Classroom script also keeps `Ascent / class / topic` folders in your Drive: static files (papers, mark schemes, PDFs) are copied, living docs get shortcuts, your submissions are never touched. Review uses FSRS-5, the scheduler in Anki (`ui/fsrs.js`, Anki's default parameters): learning steps 1m/10m, relearning 10m, intervals shown on the buttons, Anki-style fuzz and 4 a.m. day boundary, new cards per day and target retention in Setup, undo with z, and cards forgotten 8 times are suspended as leeches. Every review is logged so the parameters can be tuned to you later. Log session, Decks and Setup work as in v0; import your v0 data from Setup. Saved in `study.json` (previous version in `study.prev.json`).

**This week:** the home page shows everything due this week from your calendar feeds (ManageBac, Google Classroom class calendars, any iCal link), colour-coded, with overdue items on top and a tick box to mark things done. Add feeds on the Calendars page (link on the home page). Feeds refresh every 30 minutes; links stay on your Mac.

**Spaces:** rest the pointer on Study or Life (or click its ▾) for a drop-down of its spaces. "New Space" makes "Space 1", "Space 2"... Double-click the Study/Life button (or use "Rename" in the drop-down) to rename the space you're in. Each space keeps its own tabs; deleting one moves its tabs back to Main. Study blocking applies to every Study space.

**Drag and drop:** drag a tab along the bar and it slides into place, Safari-style. Pull it well away from the bar and it comes loose: drop it on the left or right half of the page to split, or on the sidebar to pin it. Drag the line between split panes, or the side panel's edge, to resize. In the sidebar, click an icon to open it in the side panel, double-click to open it in a tab.
| ⇧⌘1 / ⇧⌘2 | Study / Life workspace (returns to the space you last used) |

Appearance (light/dark/auto) and accent colour are in the View menu. Distraction blocking for the Study workspace is in the Workspace menu.
| ⌘⇧] / ⌘⇧[ | Next / previous tab |

## On the iPhone

`pwa/` is a web app for revising on the go: Today (top 3, the plan, what's due), flashcard review, practice questions, blurting and a focus timer, on the same synced data. Setup and details: `pwa/README.md`.

## Where data lives

`~/Library/Application Support/com.adibnaufal.ascent/`: `store.json` (bookmarks, history, downloads, open tabs) and the phishing/malware lists. `study.json` is the Study lobby, `sync.json` this device's sync bookkeeping. The sync sign-in itself is in the Mac Keychain (Windows: Credential Manager) under "com.adibnaufal.ascent.sync", not in a file; the first launch after an update may ask to allow access to it.

## Sync across devices

Study data syncs between your Mac, PC and iPhone through your own free Supabase project. Setup steps: [supabase/README.md](supabase/README.md). In Ascent: Study lobby → Setup → Sync across devices.

## Protection

Every site is checked against public phishing and malware domain lists ([malware-filter](https://gitlab.com/malware-filter) by curben, CC BY-SA 4.0), refreshed twice a day. Matching happens on your Mac; nothing you browse is sent anywhere. Finished downloads are marked as coming from the internet (the Mac's quarantine flag, Windows' Mark of the Web), so macOS checks a downloaded app before it first opens and SmartScreen checks programs on Windows.

## Ads and memory

**Ad blocking (Windows):** requests to known ad and tracking servers (Peter Lowe's list from pgl.yoyo.org, about 3,500 domains, refreshed daily) are stopped before they load. Turn it off with Develop → Block Ads; it applies to new tabs. On the Mac it isn't there yet: WebKit needs a compiled rule list for it, which can't be tested on GitHub's checks.

**Tab sleeping:** a tab left in the background for 30 minutes is unloaded to free memory and shows dimmed; opening it loads it again. Never put to sleep: the tab you're on (and its split partner), private tabs, Ascent's own pages, and music, video-call and Discord tabs.

## Tests

```
cd src-tauri && cargo test
```
