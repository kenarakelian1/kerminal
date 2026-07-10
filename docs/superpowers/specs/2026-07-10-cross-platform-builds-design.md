# Cross-platform Kerminal — Windows + Ubuntu + macOS

**Date:** 2026-07-10
**Status:** Approved (design)
**Author:** Ken Arakelian (with Claude)

## Goal

Ship Kerminal on **Ubuntu (Linux)** and **macOS** in addition to Windows, then
announce the multi-platform release. Kerminal is currently Windows-first: it
hardcodes `powershell.exe` and packages only an NSIS installer. This work makes
the app launch a sensible shell on each OS, produces installable artifacts for
all three platforms via CI, wires cross-platform auto-update, and adds the
community scaffolding (feature-request templates, Discussions, contributing
guide) that a public project needs.

## Decisions (locked)

- **macOS is shipped unsigned** for now (no Apple Developer account). This
  matches the already-unsigned Windows build. The README documents the
  Gatekeeper workaround. Notarization can be added later without rework.
- **Linux formats:** `AppImage` (auto-updating) + `.deb` (convenience download,
  apt-managed, not auto-updating).
- **macOS formats:** `.dmg` (install) + `.zip` (required by electron-updater for
  auto-update).
- Ship `.deb` and Discussions (not cut).

## Non-goals

- macOS code signing / notarization (deferred; unsigned for now).
- Windows code signing (already deferred; out of scope).
- Snap / Flatpak / Homebrew distribution (AppImage + deb is enough for v1).
- Runtime QA on macOS/Linux by the author (author is on Windows; CI proves
  build+package, first-launch verification falls to users/early adopters).

## Components & changes

### 1. Per-OS default shell (`src/main/shell.js` — new, pure/testable)

Extract shell resolution from `src/main/index.js` `defaultShell()` (currently
always `powershell.exe`) into a pure function:

```
resolveDefaultShell(platform, env, settings) -> string
  settings.shell present            -> settings.shell   (user override wins)
  platform === 'win32'              -> 'powershell.exe'
  platform === 'darwin'             -> env.SHELL || '/bin/zsh'
  otherwise (linux/*)               -> env.SHELL || '/bin/bash'
```

`index.js` calls `resolveDefaultShell(process.platform, process.env, loadSettings())`.
This mirrors the existing pure-module pattern (`update-status.js`, `carousel.js`)
and is unit-tested in isolation, DOM/Electron-free.

Also: `src/main/sync/service.js:22` `os()` currently returns `'windows' | 'linux'`;
extend to return `'macos'` for `process.platform === 'darwin'` so sync layers
resolve correctly on Mac.

### 2. Icons (`scripts/make-icon.py`)

Make the font lookup cross-platform: try Consolas Bold (Windows), then a bold
monospace fallback (e.g. DejaVu Sans Mono Bold) so the `K_` mark can be
regenerated on any OS. Keep emitting `build/icon.ico` (Windows) and
`build/icon.png` (512×512, source for the others). electron-builder derives the
macOS `.icns` and Linux PNG set from `build/icon.png` in `buildResources`, so no
`.icns` needs to be produced on Windows.

### 3. Packaging (`electron-builder.yml`)

Add alongside the existing `win`/`nsis` blocks:

```yaml
mac:
  category: public.app-category.developer-tools
  icon: build/icon.png
  target: [dmg, zip]        # zip required for electron-updater auto-update
linux:
  category: Development
  icon: build/icon.png
  maintainer: Ken Arakelian
  target: [AppImage, deb]
  desktop:
    Name: Kerminal
    Comment: A terminal built for AI coding
```

`node-pty` stays in `asarUnpack` (already configured). No change to the
`publish:` (GitHub) block. macOS build keeps `CSC_IDENTITY_AUTO_DISCOVERY=false`.

### 4. CI (`.github/workflows/build.yml`)

Replace the single `windows` job with three jobs (windows-latest,
macos-latest, ubuntu-latest). Each: checkout → setup-node 22 → `npm ci`
(rebuilds `node-pty` for that OS) → `npm run build` →
`npx electron-builder --<platform> --publish never` → upload artifacts.

On `v*` tags, each job attaches its platform's installers **and** auto-update
manifests to the GitHub release:

- Windows: `*.exe`, `*.exe.blockmap`, `latest.yml`
- macOS: `*.dmg`, `*.zip`, `*.zip.blockmap`, `latest-mac.yml`
- Linux: `*.AppImage`, `*.deb`, `latest-linux.yml`

This makes electron-updater work per-platform. macOS job sets
`CSC_IDENTITY_AUTO_DISCOVERY=false` (unsigned).

### 5. Community scaffolding

- `.github/ISSUE_TEMPLATE/feature_request.yml` — structured feature request.
- `.github/ISSUE_TEMPLATE/bug_report.yml` — structured bug report.
- `.github/ISSUE_TEMPLATE/config.yml` — link "Ideas" to GitHub Discussions.
- `CONTRIBUTING.md` — how to file issues, start discussions, send PRs.
- Enable GitHub **Discussions** on the repo (`gh api` repo setting toggle).

### 6. Docs

- `README.md` — per-OS install sections (Windows `.exe`, macOS `.dmg` + Gatekeeper
  workaround `right-click → Open` / `xattr -cr`, Linux `.AppImage`/`.deb`), and a
  note that AppImage auto-updates but `.deb` does not.
- `CLAUDE.md` — replace "Windows-first" framing with cross-platform; update the
  Packaging and Auto-update sections to describe the three-platform matrix.

### 7. Tests

`test/shell.test.js` (Vitest) covering `resolveDefaultShell()`:
- Windows → `powershell.exe`.
- macOS with `$SHELL` set → that value; unset → `/bin/zsh`.
- Linux with `$SHELL` set → that value; unset → `/bin/bash`.
- `settings.shell` override wins on every platform.

## Data flow

App boot → `resolveDefaultShell(process.platform, process.env, settings)` →
`pty.spawn(shell, ...)` (unchanged spawn logic). No IPC or renderer changes; the
renderer already treats the PTY as an opaque stream.

## Error handling

Unchanged: `spawnPty()` already catches spawn failures and prints a red error to
the terminal. If a resolved shell path is missing on an exotic Linux setup, the
existing catch surfaces it; the `$SHELL` fallback makes this rare.

## Release & announce (sequenced)

1. Bump `package.json` `0.3.1 → 0.4.0`.
2. Tag `v0.4.0`, push → CI builds and attaches Windows/macOS/Linux artifacts.
3. **Verify** the GitHub release contains all three platforms' artifacts +
   update manifests before announcing.
4. Update the LinkedIn draft to "now on Windows, macOS & Linux"; hand to user to
   post. (No auto-posting — no LinkedIn tool, and announcing is user-driven.)

## Testing strategy

- Unit: `resolveDefaultShell()` across platforms (Vitest).
- Build verification: CI green on all three runners = builds + packages succeed.
- Manual (best-effort, community): first-launch on macOS/Linux.
