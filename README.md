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

## Develop

`npm run dev` runs it from Terminal with live reload and log output.

## Shortcuts

| Keys | Action |
| --- | --- |
| ⌘T | New tab |
| ⌘W | Close tab |
| ⌘L | Address bar |
| ⌘R | Reload |
| ⌘[ / ⌘] | Back / forward |
| ⌘D | Bookmark page |
| ⌘Y | History and bookmarks |
| ⌥⌘L | Downloads |
| ⌘1–9 | Jump to tab (⌘9 = last) |
| ⌘P | Print |
| ⌘⇧T | Reopen last closed tab |
| ⌥⌘S | Split view with the previous tab |
| ⌥⌘V | Vertical tabs on/off |
| ⇧⌘L | Claude side panel |
| ⌥⌘1 / ⌥⌘2 | Study / Life workspace |

Appearance (light/dark/auto) and accent colour are in the View menu. Distraction blocking for the Study workspace is in the Workspace menu.
| ⌘⇧] / ⌘⇧[ | Next / previous tab |

## Where data lives

`~/Library/Application Support/com.adibnaufal.ascent/`: `store.json` (bookmarks, history, downloads, open tabs) and the phishing/malware lists.

## Protection

Every site is checked against public phishing and malware domain lists ([malware-filter](https://gitlab.com/malware-filter) by curben, CC BY-SA 4.0), refreshed twice a day. Matching happens on your Mac; nothing you browse is sent anywhere.

## Tests

```
cd src-tauri && cargo test
```
