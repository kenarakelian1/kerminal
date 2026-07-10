# Kerminal

A terminal built for AI coding — clickable links, full theme customization with
transparency, and image/text clipboard support. Cross-platform (Windows, macOS,
Linux), built on Electron + xterm.js + node-pty.

## Features (v1)

- **Clickable links** — URLs in output open in your default browser.
- **Full theming** — 4 built-in presets (Kerminal Dark, Tokyo Night, Catppuccin
  Mocha, Solarized Light) plus per-color overrides for all 16 ANSI colors,
  cursor, selection, foreground, and background.
- **Transparency** — window opacity slider (30–100%) with optional acrylic
  background blur (Windows).
- **Font control** — family, size, line height, cursor style/blink.
- **Clipboard** — copy (Ctrl+C with selection / Ctrl+Shift+C), paste text
  (Ctrl+V / Ctrl+Shift+V), **paste image** from clipboard (saved to a temp PNG
  and its path inserted — handy for sending screenshots to AI CLIs), and
  drag-and-drop files to insert their paths.
- **GPU rendering** via WebGL, Unicode 11, inline image protocol, search.
- **Custom frameless titlebar** with window controls; settings persist to disk.

## Install

Download the latest build for your OS from the [Releases page](https://github.com/kenarakelian1/kerminal/releases/latest).

### Windows
Run `Kerminal-<version>-Setup.exe`. The build is unsigned, so SmartScreen may warn — click **More info → Run anyway**.

### macOS
Open the `.dmg` and drag Kerminal to Applications. The build is **unsigned**, so on first launch Gatekeeper will block it:

- **Right-click the app → Open**, then confirm; or
- If macOS says the app is "damaged", clear the quarantine flag:
  ```bash
  xattr -cr /Applications/Kerminal.app
  ```

macOS builds currently target **Apple Silicon (arm64)**. Intel/universal builds are a planned follow-up.

### Linux
- **AppImage** (recommended, auto-updates): `chmod +x Kerminal-<version>.AppImage && ./Kerminal-<version>.AppImage`
- **Debian/Ubuntu** (`.deb`): `sudo dpkg -i kerminal_<version>_amd64.deb`. The `.deb` does **not** auto-update — download a newer `.deb` to upgrade.

## Run

```bash
npm install        # also rebuilds node-pty for Electron
npm run dev        # hot-reload dev
npm start          # run the production build
npm run package    # build a Windows installer (electron-builder)
```

## Keyboard

| Shortcut             | Action                              |
|----------------------|-------------------------------------|
| `Ctrl+,`             | Open settings                       |
| `Esc`                | Close settings                      |
| `Ctrl+C`             | Copy if text selected, else SIGINT  |
| `Ctrl+Shift+C`       | Always copy                         |
| `Ctrl+V` / `Shift+V` | Paste (image-aware)                 |

## Architecture

```
src/
  main/      Electron main: transparent window, node-pty (PowerShell/zsh/bash),
             IPC, link opening, clipboard image save, settings store + theme presets.
  preload/   contextBridge — the only surface the renderer can touch.
  renderer/  xterm.js terminal + addons, theming, settings drawer UI.
```

Settings are stored in Electron's per-OS `userData` dir: Windows
`%APPDATA%\kerminal\kerminal-settings.json`, macOS
`~/Library/Application Support/kerminal/kerminal-settings.json`, Linux
`~/.config/kerminal/kerminal-settings.json`.

## Roadmap

AI-coding features (chat side panel, inline command suggestions, block-based
output) are deferred to a later phase per the v1 scope.
