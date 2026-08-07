# CLAUDE.md

Guidance for working in this repo.

## What this is

Kerminal — a cross-platform terminal built for AI coding (Windows, macOS,
Linux). Electron + xterm.js frontend, `node-pty` driving a real shell
(PowerShell on Windows, `$SHELL`/zsh on macOS, `$SHELL`/bash on Linux; see
`src/main/shell.js`). v1 scope is a great themeable terminal (clickable links,
transparency, image/text clipboard); AI features (chat panel, inline
suggestions, command blocks) are deferred.

## Commands

```bash
npm install      # installs deps and rebuilds node-pty for Electron (postinstall)
npm run dev      # electron-vite dev with HMR
npm run build    # production build into out/
npm start        # run the production build (electron-vite preview)
npm run rebuild  # re-run electron-rebuild for node-pty after an Electron bump
npm run package  # build Windows installer locally (macOS/Linux via CI)
```

## Architecture

```
src/
  main/
    index.js   Electron main: frameless transparent BrowserWindow, node-pty
               (PowerShell/zsh/bash) + IPC, shell.openExternal for links,
               clipboard image save, window controls, settings/theme IPC.
    store.js   Settings persistence (%APPDATA%/kerminal/kerminal-settings.json)
               and the built-in theme presets + resolveTheme().
    updater.js      electron-updater (GitHub provider) wiring; packaged-only
                    auto-check/download, manual check, quitAndInstall.
    update-status.js Pure autoUpdater-event -> UI-status reducer (unit-tested).
    shell-integration.js  Pure per-shell OSC 7 prompt-hook builder (PowerShell/
                    bash/zsh) so the shell reports its cwd to the titlebar
                    (unit-tested); files written + args/env merged in spawnPty.
  preload/
    index.js   contextBridge `window.kerminal` — the ONLY surface the renderer
               may touch (pty, links, clipboard, settings, window).
    sync/           Settings-sync engine (cross-machine config/secrets):
      repo.js         isomorphic-git transport (commit/read/list/pull/push).
      vault.js        age secrets over the repo (enroll/revoke re-encryption).
      applier.js      layer-merge -> template -> secret-inject -> atomic write
      paths.js        + drift detection (locally-edited files flagged, not clobbered).
      agent.js        SyncAgent: pull->apply loop, status, offline handling.
      identity.js     age identity + git token via Electron safeStorage.
      service.js      facade tying identity+repo+agent+vault together.
    sync-ipc.js  ipcMain handlers bridging renderer <-> SyncService.
    tray.js      system tray + launch-on-login (background sync).
  preload/
    index.js   contextBridge `window.kerminal` — the ONLY surface the renderer
               may touch (pty, links, clipboard, settings, window, sync).
  renderer/
    index.html      Custom titlebar + settings & sync drawers + welcome-guide
                    modal markup. CSP lives here.
    styles.css      Tinted/opacity surface via `--opacity` + color-mix.
    terminal.js     xterm + addons (fit, web-links, search, unicode11, image,
                    webgl), PTY wiring, image-aware paste, drag-drop paths,
                    OSC 7 handler -> current directory in the titlebar (last
                    segment only; full path on hover).
    term-options.js Pure settings -> xterm-options derivation (unit-tested);
                    the single source of truth for the cell metrics.
    settings-ui.js  applyTheme(), settings panel controls, persistence.
    sync-ui.js      Settings-sync control panel (status, config, machines, and
                    the Managed-files list: per-item state + inline drift resolve).
    onboarding.js   First-run getting-started guide (welcome modal + carousel);
                    auto-opens once, reopenable from titlebar `?` / Settings.
    carousel.js     Pure carousel index reducer (unit-tested, DOM-free).
    osc7.js         Pure OSC 7 payload -> cwd path decoder + `cwdLabel()` short
                    display label (unit-tested).
    focus-guard.js  Swallows the first click after the window regains focus.
    updates-ui.js   Update-ready banner + Settings "About" (version, check,
                    live status). Renders the status the main process pushes.
    main.js         Bootstrap.
shared/          Pure logic reused by the sync engine (transport-agnostic):
                 contract (scopes/REPO layout), merge, template, secret-ref, age.
```

**Settings sync model:** a private Git repo is the always-on source of truth
(no server — the hub was retired; see `docs/superpowers/plans/2026-07-07-retire-hub.md`).
The agent pulls, deep-merges scoped layers (`base → os:* → machine:*`), renders
templates, decrypts `age` secrets locally, and writes atomically. Config repo
layout constants live in `shared/contract.js` (`REPO`).

## Gotchas (learned the hard way)

- **xterm proposed API**: the unicode11 and image addons require
  `allowProposedApi: true` on the `Terminal` constructor, or the renderer throws
  at construction and the PTY never starts (blank window).
- **CSP + WebAssembly**: the image addon decodes via WASM, so the meta CSP in
  `index.html` must include `script-src 'self' 'wasm-unsafe-eval'`.
- **xterm double paste**: `attachCustomKeyEventHandler` returning `false` stops
  xterm's key handling but does NOT `preventDefault()`, so the browser's native
  `paste` event still fires and xterm pastes a second time. The Ctrl+V handler
  must call `e.preventDefault()`, and our paste should use `term.paste(text)`
  (not raw `pty.write`) to keep bracketed-paste mode for safe multi-line pastes.
- **Refit after font/line-height changes**: xterm recomputes cell dimensions on
  the next frame, so `FitAddon.fit()` must be deferred with
  `requestAnimationFrame` after changing `fontSize`/`lineHeight` — fitting
  synchronously measures stale cells and overflows the viewport.
- **Construct the Terminal from the persisted settings, never a placeholder.**
  xterm measures its cell from the font at construction and FitAddon derives
  cols/rows from that cell, so `main.js` must `await api.settings.get()` *before*
  `createTerminal(host, settings)`. The terminal used to be built with hardcoded
  14px/1.2 metrics and fitted immediately, while the real settings arrived later
  over IPC and were applied with no refit: measured 1100x720 / Consolas 16px,
  that left the grid **61px wider and 72px taller than the window** (cols/rows
  stale at 132x36 when only 123x32 fit) until a manual resize. Both the
  constructor and `applyTheme()` go through `termOptions()` so they cannot
  disagree.
- **The ResizeObserver only sees the *host's* geometry.** Anything that changes
  the *cell* size without resizing the host — a font swap, a font resolving after
  first paint — will not fire it, and the grid silently keeps its old cols/rows.
  Every such path needs its own refit (`document.fonts.ready`, the settings
  drawer's `refit()`).
- **Transparency**: the xterm canvas stays transparent (`allowTransparency`,
  theme background `rgba(0,0,0,0)`); the visible tint/opacity comes from the CSS
  `--opacity` layer on `#terminal-host`/`#titlebar`. Don't set an opaque xterm
  background or transparency breaks.
- **ESM-only deps in the CJS main bundle**: `age-encryption` is ESM-only, and
  the main process bundles to CJS, so `require()`-ing it fails with
  `ERR_REQUIRE_ESM`. It must be **excluded from `externalizeDepsPlugin`** in
  `electron.vite.config.mjs` so Vite transpiles it into the bundle. `node-pty`
  (native) and `isomorphic-git` (ships CJS) stay externalized.
- **git change detection**: isomorphic-git's `statusMatrix` uses git's mtime
  "racily-clean" optimization, which misses same-second edits (common in fast
  tests). `repo.js` `commitAll` re-`add`s every file so detection is
  content-based. Don't "optimize" it back to statusMatrix-for-staging.
- **Dropped-file paths** use Electron's `File.path`, deprecated in Electron 31
  and removed in 32+. On an Electron bump, switch to `webUtils.getPathForFile`.
- **node-pty** is a native module; after changing the Electron version run
  `npm run rebuild`.
- **OSC 7 shell integration (cwd -> titlebar)** is injected via spawn args/env in
  `shell-integration.js`, never echoed into the buffer. PowerShell is delivered
  with `-EncodedCommand` (base64 UTF-16LE) to sidestep quoting, and wraps the
  existing `prompt` so a user's prompt is preserved. **zsh is the trap:** zsh
  re-resolves `ZDOTDIR` before *each* startup file, so the temp `.zshenv` must
  leave `ZDOTDIR` pointed at our temp dir (restoring the user's only long enough
  to source their real `.zshenv`) — restoring it in `.zshenv` makes zsh find the
  user's real `.zshrc` and our OSC 7 `precmd` hook never installs. The restore
  belongs at the top of the temp `.zshrc`. Integration files live under
  `app.getPath('userData')`, not `os.tmpdir()` — they're sourced by the shell, so
  a shared `/tmp` would be a local-code-injection vector.
- **Electron's installer stalls on Node 24.** `node_modules/electron/install.js`
  downloads the zip fine, then extracts it with `extract-zip`/`yauzl` — which
  silently stalls partway through the ~110MB archive: nothing throws, no promise
  settles, the loop drains and the process exits **0**. npm sees a successful
  postinstall, so you're left with a half-written `dist/` and no `path.txt`, and
  `require('electron')` throws the misleading *"Electron failed to install
  correctly, please delete node_modules/electron and try installing again"* —
  reinstalling reproduces it exactly. It is **not** antivirus and **not** a bad
  download (the cached zip's sha256 verifies). `scripts/fix-electron.mjs` (wired
  into `postinstall`) re-extracts with the platform's native unzip and writes
  `path.txt`; it's a silent no-op when Electron is healthy. CI pins **Node 22**,
  where the stock installer works.

## Packaging

`npm run package` builds the Windows NSIS installer locally
(`dist/Kerminal-<version>-Setup.exe`). macOS (`.dmg`/`.zip`) and Linux
(`.AppImage`/`.deb`) are built by CI on their native runners — see
`.github/workflows/build.yml`. Config is in `electron-builder.yml`. All builds
are unsigned (`CSC_IDENTITY_AUTO_DISCOVERY=false`); macOS users get a Gatekeeper
warning documented in the README.

**Known issue — winCodeSign symlink failure.** electron-builder downloads the
`winCodeSign` toolchain and extracts macOS `.dylib` symlinks, which Windows
refuses without admin/Developer Mode:
`ERROR: Cannot create symbolic link : A required privilege is not held`.
The Windows tools still extract fine; only those 2 macOS symlinks fail, but the
non-zero exit makes electron-builder discard the extraction. Fixes (any one):
- Enable **Windows Developer Mode** (lets non-admins create symlinks), or run
  the build from an **elevated** shell, then re-run packaging; or
- Pre-seed the cache: extract the downloaded
  `%LOCALAPPDATA%/electron-builder/Cache/winCodeSign/<tmp>.7z` and copy the tree
  to `…/winCodeSign/winCodeSign-2.6.0/` (the stable path electron-builder looks
  for), then re-run — it skips the failing extraction.

The app icon is `build/icon.ico` — a `K_` prompt mark (accent-blue on the dark
app tile), used for the exe, taskbar, and installer. Regenerate it from
`scripts/make-icon.py` if the brand changes.

## Auto-update

`electron-updater` (GitHub provider) checks releases on launch in **packaged
builds only**, auto-downloads, and raises an in-app "restart to install" banner
(`updater.js` + `updates-ui.js`). The `publish:` block in `electron-builder.yml`
embeds `app-update.yml` so the client knows where to look; CI (`build.yml`)
already attaches `latest.yml` + `.blockmap` to each `v*` release, which the
updater consumes. To ship an update: bump `package.json` `version`, tag `vX.Y.Z`,
push the tag. **Caveat:** a build only self-updates if it was itself packaged
*with* the `publish` block — the first release carrying it can't retro-fix older
installs, so auto-update goes live from that release forward. Updates work on the
unsigned build, but Windows SmartScreen may warn on install until code signing.
Per-platform update manifests (`latest.yml`, `latest-mac.yml`, `latest-linux.yml`)
are attached to each release by CI; the macOS `.zip` and the Linux `.AppImage`
self-update, but the Linux `.deb` does not (apt-managed).

**Don't publish the release before the assets land.** A published release with no
`latest.yml` makes every installed client fail its update check with a confusing
`404 … Please double check that your authentication token is correct` (the 404 is
really "asset missing", not an auth problem). Push the tag, confirm the CI run
actually started, and let it create/populate the release — or write the notes into
a **draft** and let CI publish it. Note that drafting is not a durable hold:
`softprops/action-gh-release` sets `draft: false` when it attaches files, so the
next successful build publishes whatever draft exists for that tag.

**If no CI run appears after pushing a tag**, check
[githubstatus.com](https://www.githubstatus.com) before debugging the workflow —
during an Actions incident, webhook triggers get throttled and pushes silently
create no run at all. `gh workflow run build.yml --ref vX.Y.Z` dispatches the same
build manually, and `refs/tags/v*` still satisfies the attach step's condition, so
a dispatched run releases identically to a pushed tag.

## Verifying changes

`npm run build` catches compile errors. To confirm the PTY actually works, check
the main-process log for `[kerminal] PTY spawned, pid=...` and that a
`powershell.exe` child exists. Press F12 in the window for DevTools.
