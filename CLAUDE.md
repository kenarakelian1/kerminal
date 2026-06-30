# CLAUDE.md

Guidance for working in this repo.

## What this is

Kerminal — a Windows-first terminal built for AI coding. Electron + xterm.js
frontend, `node-pty` driving a real PowerShell session. v1 scope is a great
themeable terminal (clickable links, transparency, image/text clipboard);
AI features (chat panel, inline suggestions, command blocks) are deferred.

## Commands

```bash
npm install      # installs deps and rebuilds node-pty for Electron (postinstall)
npm run dev      # electron-vite dev with HMR
npm run build    # production build into out/
npm start        # run the production build (electron-vite preview)
npm run rebuild  # re-run electron-rebuild for node-pty after an Electron bump
npm run package  # electron-builder Windows installer
```

## Architecture

```
src/
  main/
    index.js   Electron main: frameless transparent BrowserWindow, node-pty
               (PowerShell) + IPC, shell.openExternal for links, clipboard
               image save, window controls, settings/theme IPC.
    store.js   Settings persistence (%APPDATA%/kerminal/kerminal-settings.json)
               and the built-in theme presets + resolveTheme().
  preload/
    index.js   contextBridge `window.kerminal` — the ONLY surface the renderer
               may touch (pty, links, clipboard, settings, window).
  renderer/
    index.html      Custom titlebar + settings drawer markup. CSP lives here.
    styles.css      Tinted/opacity surface via `--opacity` + color-mix.
    terminal.js     xterm + addons (fit, web-links, search, unicode11, image,
                    webgl), PTY wiring, image-aware paste, drag-drop paths.
    settings-ui.js  applyTheme(), settings panel controls, persistence.
    main.js         Bootstrap.
```

## Gotchas (learned the hard way)

- **xterm proposed API**: the unicode11 and image addons require
  `allowProposedApi: true` on the `Terminal` constructor, or the renderer throws
  at construction and the PTY never starts (blank window).
- **CSP + WebAssembly**: the image addon decodes via WASM, so the meta CSP in
  `index.html` must include `script-src 'self' 'wasm-unsafe-eval'`.
- **Transparency**: the xterm canvas stays transparent (`allowTransparency`,
  theme background `rgba(0,0,0,0)`); the visible tint/opacity comes from the CSS
  `--opacity` layer on `#terminal-host`/`#titlebar`. Don't set an opaque xterm
  background or transparency breaks.
- **Dropped-file paths** use Electron's `File.path`, deprecated in Electron 31
  and removed in 32+. On an Electron bump, switch to `webUtils.getPathForFile`.
- **node-pty** is a native module; after changing the Electron version run
  `npm run rebuild`.

## Verifying changes

`npm run build` catches compile errors. To confirm the PTY actually works, check
the main-process log for `[kerminal] PTY spawned, pid=...` and that a
`powershell.exe` child exists. Press F12 in the window for DevTools.
