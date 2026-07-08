# Automatic Update Feature — Design

**Status:** approved design
**Date:** 2026-07-08

## Goal

Let Kerminal update itself: on launch it checks GitHub Releases, downloads a
newer version in the background, and offers a one-click restart to install.
A manual "Check for updates" control lives in Settings.

## Foundation (already in place)

- CI (`.github/workflows/build.yml`) packages the NSIS installer on `v*` tags and
  attaches `*.exe`, `*.exe.blockmap`, and `latest.yml` to the GitHub Release.
- Repo is **public**, so update downloads need no token.
- Releases exist (`v0.2.1`, …) already carrying `latest.yml` + blockmap — exactly
  what `electron-updater` consumes.

The missing piece is purely client-side wiring plus an electron-builder `publish`
block so the packaged app embeds `app-update.yml`.

## Approach

Use **`electron-updater`** (electron-builder's official updater) with the GitHub
provider. It reads the published `latest.yml`/blockmap, does delta downloads, and
runs the NSIS silent install on quit. Rejected alternatives: a hand-rolled
Releases-API updater (more code, no delta updates); `update-electron-app`
(Squirrel-based, doesn't fit electron-builder/NSIS).

## UX

**Automatic:** on launch (packaged builds only) → check → auto-download in the
background → on completion, show a **persistent, dismissible banner** below the
titlebar: *"⬆ Kerminal X.Y.Z is ready — [Restart]"*. Restart → `quitAndInstall()`.

**Manual:** a Settings **About** section shows the current version and a
"Check for updates" button, with live status text (up to date / downloading N% /
ready / error).

## Components

| File | Change |
|------|--------|
| `electron-builder.yml` | add `publish: { provider: github, owner: kenarakelian1, repo: kerminal }` (embeds `app-update.yml`) |
| `package.json` | add `electron-updater` dependency |
| `src/main/updater.js` | *new* — wraps `autoUpdater`: `isPackaged` guard, `autoDownload: true`, `autoInstallOnAppQuit: true`; `check()`, `install()`; forwards normalized status to the window |
| `src/main/index.js` | init updater after window ready; IPC `update:check`, `update:install`, `app:version`; relay status via `webContents.send('update:status', …)` |
| `src/preload/index.js` | expose `updates: { check, install, getVersion, onStatus }` |
| `src/renderer/update-status.js` | *new* — **pure** reducer `(event, payload) → { state, version, percent, message }` |
| `src/renderer/update-status.test.js` | *new* — reducer unit tests |
| `src/renderer/updates-ui.js` | *new* — banner (show on `downloaded`, Restart, dismiss) + About section wiring |
| `src/renderer/index.html` | banner markup (below titlebar) + Settings About section |
| `src/renderer/styles.css` | banner + About styles (theme-var driven) |
| `src/renderer/main.js` | init updates UI |

## Status model

The pure reducer maps `autoUpdater` events to one object the UI renders:

| autoUpdater event | state | notes |
|-------------------|-------|-------|
| `checking-for-update` | `checking` | About: "Checking…" |
| `update-available` | `available` | carries `version` |
| `download-progress` | `downloading` | carries `percent` |
| `update-downloaded` | `downloaded` | carries `version`; raises the banner |
| `update-not-available` | `not-available` | About: "You're up to date." |
| `error` | `error` | carries `message`; never crashes |

Only `downloaded` raises the banner; every state updates the About section.

## Data flow

```
app ready (packaged) → autoUpdater.checkForUpdatesAndNotify()
autoUpdater events → updater.js → webContents.send('update:status', reducer(event,payload))
renderer updates-ui → render banner + About

manual: About "Check" → ipc 'update:check' → autoUpdater.checkForUpdates()
banner Restart → ipc 'update:install' → autoUpdater.quitAndInstall()
```

## Dev / safety handling

- `autoUpdater` only runs when `app.isPackaged`. In dev, the auto-check is skipped
  and a manual check returns a friendly `error`/`dev` status
  ("Updates are only available in the installed app").
- All `autoUpdater` errors are caught and surfaced as `error` status — never a crash.

## Testing

- **Unit (Vitest, node):** the `update-status` reducer — every event maps to the
  right state, `percent`/`version`/`message` carried through, unknown events
  ignored. (Same pure-reducer style as `carousel`/`focus-guard`.)
- **Build:** `npm run build` compiles with the new main/renderer modules.
- **Real verification (out of band):** tag a release, install it, tag a higher
  one, confirm the banner appears and Restart installs it. Cannot be done in the
  sandbox (no packaged build / no network to releases).

## Caveats (accepted)

1. **First working update is the next release.** Installed `v0.2.1` has no
   `app-update.yml`; self-update goes live from the version shipping this feature.
2. **Unsigned app.** electron-updater updates unsigned NSIS, but SmartScreen may
   warn on install. Code signing is a separate, deferred effort.

## Non-goals (deferred)

- No "disable automatic updates" toggle (auto-check always on in v1).
- No in-app changelog / release-notes display.
- No auto-update for platforms other than Windows/NSIS (only target today).
