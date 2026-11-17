# Ascent

A personal study browser. Phase 1: the browser shell (tabs, address bar, bookmarks, history, Safari-style shortcuts) plus a start page that tests the things school needs.

## Run it (Mac)

```
cd ~/Projects/ascent
npm install
npm run dev
```

The first run compiles everything and takes a few minutes. Later runs are fast.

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
| ⌘⇧] / ⌘⇧[ | Next / previous tab |

## Where data lives

Bookmarks and history: `~/Library/Application Support/com.adibnaufal.ascent/store.json`

## Tests

```
cd src-tauri && cargo test
```
