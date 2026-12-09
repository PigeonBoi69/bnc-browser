# BNC Browser

A Windows browser written for one person's home lab. It is its own app (own window, tab strip, groups, pages, settings) on top of the Chromium engine through Electron. It is not a Firefox or Chrome reskin and contains no Mozilla code. (An earlier Firefox-rebrand attempt was dropped and is not part of this repository.)

## What it does

- **Tab groups**: named, coloured groups (Servers, Money...). Right-click a tab, *Add to new group*; click a group's chip to collapse it, double-click to rename, right-click for colour, ungroup, close group. Drag tabs to reorder or drop them onto a group. Pin tabs. Tabs run **across the top or down the left side** (Settings, General).
- **Memory limit**: Settings, Memory. Pick the most memory BNC Browser may use. Over it, the tabs you have not touched for longest are unloaded (they stay in the strip and reload when clicked). Never unloaded: the current tab, tabs playing sound, pinned tabs. It also caps each page's JavaScript heap (after a restart). See what uses memory at `bnc://memory`.
- **bnc:// pages**: a real URL scheme. `bnc://settings`, `bnc://bookmarks`, `bnc://history`, `bnc://downloads`, `bnc://memory`, `bnc://about`, `bnc://newtab`. Links to them work from anywhere.
- **New tab**: search box (BNC Search), shortcut tiles (yours and most visited) and, along the bottom, your Nextcloud **tasks and calendar**.
- **BNC Search** (`search.bncplayer.com`) is the default search, with typing suggestions. Change it in Settings.
- **Address bar** with bookmark/history/search suggestions, find in page (Ctrl+F), zoom, downloads page, print, developer tools, reopen closed tab (Ctrl+Shift+T), session restore.
- **Bookmarks** with a bookmarks bar and **import** from Chrome, Edge, Brave, Vivaldi, Chromium and Firefox profiles on this computer, or from an exported bookmarks file.
- **Passwords**: the official Bitwarden extension (Chrome build, from Bitwarden's GitHub releases) runs inside BNC Browser with a toolbar button, popup and autofill. Point it at your Vaultwarden once (Log in, server selector, Self-hosted). BNC Browser itself never saves or fills passwords. Settings also has an *Open my vault* button.
- **Privacy**: sends Global Privacy Control and Do Not Track, asks before a site may use camera, microphone, location, notifications or clipboard read (and remembers your choice), pages get no access to the browser internals, Nextcloud app password is encrypted with Windows (DPAPI) and kept out of any file in the repo.

## Install and run

```
npm install
npm run fetch-bitwarden   # once: downloads Bitwarden's Chrome build into extensions/
npm run dist:win     # release\BNC-Browser-<version>-setup.exe and ...-portable.exe
npm start            # run from source
```

Run the installer (per user, no admin), or run the portable exe from anywhere: it keeps its settings in a `BNC Browser Data` folder next to itself. The build is not code-signed, so Windows SmartScreen will warn: *More info, Run anyway*. Settings has a button to make it the default browser (Windows asks you to confirm).

### Nextcloud

Settings, Nextcloud. Server address, user name and an **app password** (Nextcloud, Settings, Security, Create new app password).

## Updates

The engine is Electron, which bundles Chromium; Chromium security fixes arrive when Electron is updated. `bnc://about` has a button that checks the latest Electron release. `npm run update-engine` installs the newest Electron and rebuilds the installer. There is no automatic updater yet: you re-run the installer.

## Layout

| | |
| --- | --- |
| `main.js` | window, tabs, groups, memory governor, bnc:// protocol, downloads, permissions |
| `ui/` | the browser chrome (tab strip, address bar, find bar) |
| `pages/` | bnc:// pages |
| `lib/` | URL input rules, memory policy, importers, Nextcloud client, storage |
| `tests/` | unit tests and tests that start the real app |

## Tests

`npm test` (pure logic: address input, memory policy, importers, calendar parsing, Nextcloud client against a fake server). `npm run test:app` starts the real app and checks tabs, groups, bnc:// pages, memory unloading, vertical layout, Nextcloud (with the password check), and session restore. `npm run test:ext` checks Bitwarden loads and injects. `node --test tests/packaged.test.js` smoke-tests the built exe.

## Limits (v1)

- **Extensions are limited.** Chrome extensions load through the `electron-chrome-extensions` library on top of Electron's partial extension support. Bitwarden is verified (loads, toolbar icon, popup, content scripts reach pages). Others may work or not, there is no extension store or manager UI yet, and **Firefox add-ons (AMO) cannot run at all**. Not tested: a full Vaultwarden login and fill (needs your real vault).
- **The memory limit is soft.** Windows will not let this app put a hard ceiling on itself from Electron, so it is checked every 3 seconds and acted on by unloading tabs. It can be passed briefly, and if the current tab alone is over the limit it shows a notice instead. Memory is measured as the app's private bytes (similar to Task Manager's "Memory" column).
- Windows only. No sync. No automatic updates. No password manager, translation, reader mode or per-site settings page. Tab drag is within the tab strip only.
- Tabs in the same site can share a process, so per-tab memory in `bnc://memory` is the process's total.

## Licence and trademarks

Your own code, MIT. Electron (MIT), electron-chrome-extensions (MIT), the Bitwarden extension (GPL-3.0, fetched at build time and not stored in this repo; the released installers include it, its source is at github.com/bitwarden/clients) and Chromium (BSD-style, plus third-party licences listed in the app folder's `LICENSES.chromium.html`) are bundled. "BNC" and the logo are yours; nothing here uses the Mozilla, Google or Microsoft names or logos, and the user agent presents as Chromium without the Electron tag so sites work.
