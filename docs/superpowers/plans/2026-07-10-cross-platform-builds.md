# Cross-platform Kerminal (Windows + Ubuntu + macOS) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Kerminal on Ubuntu (Linux) and macOS alongside Windows, then release `v0.4.0` and announce.

**Architecture:** The app spawns a PTY with a hardcoded `powershell.exe`; make shell selection OS-aware via a pure resolver. Add macOS to the settings-sync os-scope whitelist. Add `mac`/`linux` electron-builder targets and a three-platform CI matrix that attaches installers + auto-update manifests to GitHub releases. Add community scaffolding and docs. Do the work on a feature branch so CI (which runs on `pull_request`) validates cross-platform packaging **before** any release is cut.

**Tech Stack:** Electron, electron-vite, electron-builder, node-pty, Vitest, GitHub Actions, Python/Pillow (icon).

## Global Constraints

- Runtime: Node 22 in CI; ESM modules throughout (`import`/`export`).
- Tests co-located as `*.test.js` next to the module; run with `npm test` (Vitest `vitest run`).
- macOS and Windows builds are **unsigned** (`CSC_IDENTITY_AUTO_DISCOVERY=false`). No notarization.
- macOS build targets the CI host arch (Apple Silicon / arm64) for v1; Intel/universal is a documented follow-up, not in scope.
- Linux formats: `AppImage` (auto-updating) + `.deb` (not auto-updating). macOS formats: `.dmg` + `.zip` (zip required for auto-update).
- Do not force-push. Commit after every green step. Keep `node-pty` in `asarUnpack` (already configured).
- App id / product name unchanged: `com.kerminal.app` / `Kerminal`.

---

### Task 1: OS-aware default shell

**Files:**
- Create: `src/main/shell.js`
- Test: `src/main/shell.test.js`
- Modify: `src/main/index.js` (imports near line 11; `defaultShell()` at lines 17-24)

**Interfaces:**
- Produces: `resolveDefaultShell(platform, env, settings) -> string` — `platform` is a `process.platform` value, `env` is a `process.env`-like object, `settings` is the loaded settings object (may be `{}`).

- [ ] **Step 1: Write the failing test**

Create `src/main/shell.test.js`:

```js
import { test, expect } from 'vitest'
import { resolveDefaultShell } from './shell.js'

test('user setting overrides everything on every platform', () => {
  const s = { shell: '/usr/bin/fish' }
  expect(resolveDefaultShell('win32', {}, s)).toBe('/usr/bin/fish')
  expect(resolveDefaultShell('darwin', { SHELL: '/bin/zsh' }, s)).toBe('/usr/bin/fish')
  expect(resolveDefaultShell('linux', { SHELL: '/bin/bash' }, s)).toBe('/usr/bin/fish')
})

test('windows defaults to powershell', () => {
  expect(resolveDefaultShell('win32', {}, {})).toBe('powershell.exe')
})

test('macos uses $SHELL then falls back to zsh', () => {
  expect(resolveDefaultShell('darwin', { SHELL: '/opt/homebrew/bin/fish' }, {})).toBe('/opt/homebrew/bin/fish')
  expect(resolveDefaultShell('darwin', {}, {})).toBe('/bin/zsh')
})

test('linux uses $SHELL then falls back to bash', () => {
  expect(resolveDefaultShell('linux', { SHELL: '/usr/bin/zsh' }, {})).toBe('/usr/bin/zsh')
  expect(resolveDefaultShell('linux', {}, {})).toBe('/bin/bash')
})

test('tolerates missing env and settings', () => {
  expect(resolveDefaultShell('linux', undefined, undefined)).toBe('/bin/bash')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- src/main/shell.test.js`
Expected: FAIL — cannot resolve `./shell.js` / `resolveDefaultShell is not a function`.

- [ ] **Step 3: Write minimal implementation**

Create `src/main/shell.js`:

```js
// Resolve the shell to spawn for the PTY, per platform.
// A user-configured `settings.shell` always wins; otherwise pick a sane
// per-OS default, honoring $SHELL on unix.
export function resolveDefaultShell(platform, env, settings) {
  if (settings && settings.shell) return settings.shell
  if (platform === 'win32') return 'powershell.exe'
  if (platform === 'darwin') return (env && env.SHELL) || '/bin/zsh'
  return (env && env.SHELL) || '/bin/bash'
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- src/main/shell.test.js`
Expected: PASS (5 tests).

- [ ] **Step 5: Wire the resolver into `index.js`**

In `src/main/index.js`, add to the local imports (after line 11):

```js
import { resolveDefaultShell } from './shell.js'
```

Replace the existing `defaultShell()` (lines 17-24):

```js
function defaultShell() {
  const s = loadSettings()
  if (s.shell) return s.shell
  // Prefer PowerShell on Windows; fall back to comspec.
  return process.env.COMSPEC && /cmd\.exe$/i.test(process.env.COMSPEC)
    ? 'powershell.exe'
    : 'powershell.exe'
}
```

with:

```js
function defaultShell() {
  return resolveDefaultShell(process.platform, process.env, loadSettings())
}
```

- [ ] **Step 6: Verify the build still compiles**

Run: `npm run build`
Expected: builds `out/` with no errors.

- [ ] **Step 7: Commit**

```bash
git add src/main/shell.js src/main/shell.test.js src/main/index.js
git commit -m "feat(shell): OS-aware default shell (zsh on macOS, bash on Linux)"
```

---

### Task 2: macOS in the settings-sync os-scope

**Files:**
- Modify: `shared/contract.js` (line 1 `SCOPES`; lines 14-17 `osScope`)
- Modify: `shared/contract.test.js` (extend os-scope assertions)
- Modify: `src/main/sync/service.js` (line 22 `os()`)

**Interfaces:**
- Consumes: `osScope(os)` from `shared/contract.js`.
- Produces: `os()` on `SyncService` now returns `'windows' | 'macos' | 'linux'`; `osScope('macos') -> 'os:macos'`.

- [ ] **Step 1: Write the failing test**

In `shared/contract.test.js`, extend the `layerOrder` test (lines 14-18) to add macOS:

```js
test('layerOrder is base -> os -> machine', () => {
  expect(osScope('windows')).toBe('os:windows')
  expect(osScope('macos')).toBe('os:macos')
  expect(machineScope('thinkpad')).toBe('machine:thinkpad')
  expect(layerOrder('linux', 'thinkpad')).toEqual(['base', 'os:linux', 'machine:thinkpad'])
  expect(layerOrder('macos', 'mbp')).toEqual(['base', 'os:macos', 'machine:mbp'])
})
```

And add `SCOPES.OS_MACOS` to the constants test (lines 7-12):

```js
  expect(SCOPES.OS_MACOS).toBe('os:macos')
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- shared/contract.test.js`
Expected: FAIL — `osScope('macos')` throws `unsupported os: macos`; `SCOPES.OS_MACOS` is undefined.

- [ ] **Step 3: Update the contract**

In `shared/contract.js`, replace line 1:

```js
export const SCOPES = { BASE: 'base', OS_WINDOWS: 'os:windows', OS_LINUX: 'os:linux' }
```

with:

```js
export const SCOPES = { BASE: 'base', OS_WINDOWS: 'os:windows', OS_MACOS: 'os:macos', OS_LINUX: 'os:linux' }
```

Replace `osScope` (lines 14-17):

```js
export function osScope(os) {
  if (os !== 'windows' && os !== 'linux') throw new Error(`unsupported os: ${os}`)
  return `os:${os}`
}
```

with:

```js
export function osScope(os) {
  if (os !== 'windows' && os !== 'macos' && os !== 'linux') throw new Error(`unsupported os: ${os}`)
  return `os:${os}`
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- shared/contract.test.js`
Expected: PASS.

- [ ] **Step 5: Map darwin in the sync service**

In `src/main/sync/service.js`, replace line 22:

```js
  os() { return process.platform === 'win32' ? 'windows' : 'linux' }
```

with:

```js
  os() {
    if (process.platform === 'win32') return 'windows'
    if (process.platform === 'darwin') return 'macos'
    return 'linux'
  }
```

- [ ] **Step 6: Run the full suite to confirm no regressions**

Run: `npm test`
Expected: PASS (all existing suites + the new assertions).

- [ ] **Step 7: Commit**

```bash
git add shared/contract.js shared/contract.test.js src/main/sync/service.js
git commit -m "feat(sync): recognize macOS as an os scope (os:macos)"
```

---

### Task 3: Cross-platform icon generation

**Files:**
- Modify: `scripts/make-icon.py` (font lookup at line 17 / usage at line 28)

**Interfaces:** none (build-time script). Still emits `build/icon.png` and `build/icon.ico`; electron-builder derives macOS `.icns` and Linux PNGs from `build/icon.png`.

- [ ] **Step 1: Make the font lookup cross-platform**

In `scripts/make-icon.py`, replace the constant (line 17):

```python
FONT = "C:/Windows/Fonts/consolab.ttf"
```

with a candidate list:

```python
FONT_CANDIDATES = [
    "C:/Windows/Fonts/consolab.ttf",                                   # Windows (Consolas Bold)
    "/System/Library/Fonts/SFNSMono.ttf",                              # macOS
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",        # Debian/Ubuntu
    "/usr/share/fonts/dejavu/DejaVuSansMono-Bold.ttf",                 # Fedora/Arch
]
```

Replace the font load (line 28):

```python
font = ImageFont.truetype(FONT, 340)
```

with a fallback loop:

```python
def load_font(size):
    import os
    for path in FONT_CANDIDATES:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    raise SystemExit(
        "No bold monospace font found. Install DejaVu Sans Mono, or edit "
        "FONT_CANDIDATES in scripts/make-icon.py."
    )

font = load_font(340)
```

- [ ] **Step 2: Regenerate and verify the icons**

Run: `python scripts/make-icon.py`
Expected: prints `wrote build/icon.png and build/icon.ico`; `build/icon.png` and `build/icon.ico` are updated.

- [ ] **Step 3: Commit**

```bash
git add scripts/make-icon.py build/icon.png build/icon.ico
git commit -m "build(icon): cross-platform font lookup for the K_ mark"
```

---

### Task 4: electron-builder macOS + Linux targets

**Files:**
- Modify: `electron-builder.yml` (append `mac`, `dmg`, `linux` blocks after the `nsis` block)

**Interfaces:** none. Produces `.dmg`/`.zip` (mac) and `.AppImage`/`.deb` (linux) plus `latest-mac.yml`/`latest-linux.yml` when packaged.

- [ ] **Step 1: Add the mac and linux target blocks**

Append to `electron-builder.yml` (after the existing `nsis:` block):

```yaml
mac:
  category: public.app-category.developer-tools
  icon: build/icon.png
  target:
    - target: dmg
    - target: zip
  # Unsigned build; skip the automatic identity discovery so CI does not try
  # to sign. Gatekeeper workaround is documented in the README.

dmg:
  artifactName: ${productName}-${version}.${ext}

linux:
  category: Development
  icon: build/icon.png
  maintainer: Ken Arakelian <kenarakelian1@gmail.com>
  synopsis: A terminal built for AI coding
  description: A themeable terminal with clickable links, transparency, and image/text clipboard.
  target:
    - target: AppImage
    - target: deb
  desktop:
    entry:
      Name: Kerminal
      Comment: A terminal built for AI coding
      Categories: Development;Utility;TerminalEmulator;
```

- [ ] **Step 2: Validate the YAML parses**

Run: `node -e "const y=require('js-yaml');const fs=require('fs');console.log(Object.keys(y.load(fs.readFileSync('electron-builder.yml','utf8'))))"`

If `js-yaml` is not installed, instead run: `npx --yes js-yaml electron-builder.yml > /dev/null && echo OK`
Expected: prints the top-level keys (including `mac`, `dmg`, `linux`) or `OK`. No parse error.

> Note: full macOS/Linux packaging cannot be exercised on a Windows dev box; it is verified by CI in Task 5 (which runs on the PR).

- [ ] **Step 3: Commit**

```bash
git add electron-builder.yml
git commit -m "build: add macOS (dmg/zip) and Linux (AppImage/deb) targets"
```

---

### Task 5: Three-platform CI build

**Files:**
- Modify: `.github/workflows/build.yml` (replace the single `windows` job with a matrix)

**Interfaces:** none. On `v*` tags, attaches each platform's installers + update manifests to the GitHub release.

- [ ] **Step 1: Replace the jobs section with a matrix**

Replace the entire `jobs:` block in `.github/workflows/build.yml` with:

```yaml
jobs:
  build:
    name: Build ${{ matrix.name }}
    runs-on: ${{ matrix.os }}
    strategy:
      fail-fast: false
      matrix:
        include:
          - os: windows-latest
            name: windows
            flag: "--win"
            files: |
              dist/*.exe
              dist/*.exe.blockmap
              dist/latest.yml
          - os: macos-latest
            name: macos
            flag: "--mac"
            files: |
              dist/*.dmg
              dist/*.zip
              dist/*.zip.blockmap
              dist/latest-mac.yml
          - os: ubuntu-latest
            name: linux
            flag: "--linux"
            files: |
              dist/*.AppImage
              dist/*.deb
              dist/latest-linux.yml
    steps:
      - name: Checkout
        uses: actions/checkout@v7

      - name: Setup Node
        uses: actions/setup-node@v6
        with:
          node-version: 22
          cache: npm

      # npm ci runs postinstall (electron-builder install-app-deps), which
      # rebuilds node-pty against Electron for this runner's OS.
      - name: Install dependencies
        run: npm ci

      - name: Build (main/preload/renderer)
        run: npm run build

      - name: Package
        run: npx electron-builder ${{ matrix.flag }} --publish never
        env:
          CSC_IDENTITY_AUTO_DISCOVERY: 'false'
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}

      - name: Upload installer artifacts
        uses: actions/upload-artifact@v7
        with:
          name: kerminal-${{ matrix.name }}
          path: ${{ matrix.files }}
          if-no-files-found: error

      - name: Attach to release (tags only)
        if: startsWith(github.ref, 'refs/tags/v')
        uses: softprops/action-gh-release@v3
        with:
          files: ${{ matrix.files }}
```

(Leave the `name`, `on`, and `permissions` sections above `jobs:` unchanged.)

- [ ] **Step 2: Validate the workflow YAML parses**

Run: `npx --yes js-yaml .github/workflows/build.yml > /dev/null && echo OK`
Expected: `OK`, no parse error.

- [ ] **Step 3: Commit**

```bash
git add .github/workflows/build.yml
git commit -m "ci: build Windows, macOS, and Linux in a matrix with per-OS release assets"
```

> The real verification of Tasks 4-5 is CI going green on all three runners. That happens when the branch's PR is opened (Task 8, Step 2).

---

### Task 6: Community scaffolding (feature requests)

**Files:**
- Create: `.github/ISSUE_TEMPLATE/feature_request.yml`
- Create: `.github/ISSUE_TEMPLATE/bug_report.yml`
- Create: `.github/ISSUE_TEMPLATE/config.yml`
- Create: `CONTRIBUTING.md`

- [ ] **Step 1: Add the feature-request template**

Create `.github/ISSUE_TEMPLATE/feature_request.yml`:

```yaml
name: Feature request
description: Suggest an idea or improvement for Kerminal
title: "[Feature]: "
labels: ["enhancement"]
body:
  - type: textarea
    id: problem
    attributes:
      label: What problem does this solve?
      description: What are you trying to do that Kerminal makes hard today?
    validations:
      required: true
  - type: textarea
    id: solution
    attributes:
      label: Proposed solution
      description: What would you like Kerminal to do?
    validations:
      required: true
  - type: textarea
    id: alternatives
    attributes:
      label: Alternatives considered
      description: Other approaches or workarounds you've tried.
    validations:
      required: false
  - type: dropdown
    id: os
    attributes:
      label: Which platform(s)?
      multiple: true
      options:
        - Windows
        - macOS
        - Linux
    validations:
      required: false
```

- [ ] **Step 2: Add the bug-report template**

Create `.github/ISSUE_TEMPLATE/bug_report.yml`:

```yaml
name: Bug report
description: Report something that isn't working
title: "[Bug]: "
labels: ["bug"]
body:
  - type: textarea
    id: what
    attributes:
      label: What happened?
      description: What went wrong, and what did you expect instead?
    validations:
      required: true
  - type: textarea
    id: repro
    attributes:
      label: Steps to reproduce
      value: |
        1.
        2.
        3.
    validations:
      required: true
  - type: dropdown
    id: os
    attributes:
      label: Operating system
      options:
        - Windows
        - macOS
        - Linux
    validations:
      required: true
  - type: input
    id: version
    attributes:
      label: Kerminal version
      placeholder: e.g. 0.4.0
    validations:
      required: true
```

- [ ] **Step 3: Route "Ideas" to Discussions**

Create `.github/ISSUE_TEMPLATE/config.yml`:

```yaml
blank_issues_enabled: false
contact_links:
  - name: 💡 Ideas & open-ended discussion
    url: https://github.com/kenarakelian1/kerminal/discussions/categories/ideas
    about: Share ideas, ask questions, or discuss direction before filing a formal request.
```

- [ ] **Step 4: Add CONTRIBUTING.md**

Create `CONTRIBUTING.md`:

```markdown
# Contributing to Kerminal

Thanks for your interest in improving Kerminal!

## Requesting a feature

- **Concrete, actionable idea?** Open a [feature request](https://github.com/kenarakelian1/kerminal/issues/new?template=feature_request.yml).
- **Open-ended idea or question?** Start a [Discussion](https://github.com/kenarakelian1/kerminal/discussions).

## Reporting a bug

Open a [bug report](https://github.com/kenarakelian1/kerminal/issues/new?template=bug_report.yml). Include your OS and Kerminal version.

## Sending a pull request

1. Fork and create a branch off `main`.
2. `npm install` (rebuilds `node-pty` for Electron via postinstall).
3. Make your change. Add or update tests (`npm test`).
4. `npm run build` to confirm it compiles.
5. Open a PR against `main`.

By contributing you agree your contributions are licensed under the project's Apache-2.0 license.
```

- [ ] **Step 5: Enable GitHub Discussions on the repo**

Run: `gh api -X PATCH repos/kenarakelian1/kerminal -f has_discussions=true --jq '.has_discussions'`
Expected: prints `true`.

- [ ] **Step 6: Commit**

```bash
git add .github/ISSUE_TEMPLATE CONTRIBUTING.md
git commit -m "docs: add issue templates, contributing guide, enable Discussions"
```

---

### Task 7: Documentation

**Files:**
- Modify: `README.md` (installation / platform sections)
- Modify: `CLAUDE.md` ("What this is", Packaging, Auto-update sections)

- [ ] **Step 1: Update README with per-OS install instructions**

In `README.md`, ensure there is an **Install** section covering all three platforms. Add (or replace the existing install section with) this content:

```markdown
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
```

- [ ] **Step 2: Update CLAUDE.md framing**

In `CLAUDE.md`, under `## What this is`, replace the opening sentence:

```
Kerminal — a Windows-first terminal built for AI coding. Electron + xterm.js
frontend, `node-pty` driving a real PowerShell session.
```

with:

```
Kerminal — a cross-platform terminal built for AI coding (Windows, macOS,
Linux). Electron + xterm.js frontend, `node-pty` driving a real shell
(PowerShell on Windows, `$SHELL`/zsh on macOS, `$SHELL`/bash on Linux; see
`src/main/shell.js`).
```

- [ ] **Step 3: Update CLAUDE.md Packaging section**

In `CLAUDE.md`, under `## Packaging`, replace the first paragraph:

```
`npm run package` builds and runs electron-builder to produce
`dist/Kerminal-<version>-Setup.exe` (NSIS). Config is in `electron-builder.yml`.
The app is unsigned; build with `CSC_IDENTITY_AUTO_DISCOVERY=false`.
```

with:

```
`npm run package` builds the Windows NSIS installer locally
(`dist/Kerminal-<version>-Setup.exe`). macOS (`.dmg`/`.zip`) and Linux
(`.AppImage`/`.deb`) are built by CI on their native runners — see
`.github/workflows/build.yml`. Config is in `electron-builder.yml`. All builds
are unsigned (`CSC_IDENTITY_AUTO_DISCOVERY=false`); macOS users get a Gatekeeper
warning documented in the README.
```

- [ ] **Step 4: Update CLAUDE.md Auto-update note**

In `CLAUDE.md`, under `## Auto-update`, append this sentence to the first paragraph:

```
Per-platform update manifests (`latest.yml`, `latest-mac.yml`, `latest-linux.yml`)
are attached to each release by CI; the macOS `.zip` and the Linux `.AppImage`
self-update, but the Linux `.deb` does not (apt-managed).
```

- [ ] **Step 5: Commit**

```bash
git add README.md CLAUDE.md
git commit -m "docs: cross-platform install instructions and updated project notes"
```

---

### Task 8: Release v0.4.0 and announce

**Files:**
- Modify: `package.json` (version)

**This task is gated on explicit user go-ahead before the tag push (outward-facing release).**

- [ ] **Step 1: Bump the version**

In `package.json`, change `"version": "0.3.1"` to `"version": "0.4.0"`. Commit:

```bash
git add package.json
git commit -m "chore(release): v0.4.0"
```

- [ ] **Step 2: Open a PR so CI validates all three platforms**

```bash
git push -u origin <branch>
gh pr create --base main --title "Cross-platform builds: Windows + macOS + Linux" --body "Adds macOS and Linux builds, OS-aware shell, three-platform CI, community scaffolding, and docs. Closes the cross-platform milestone."
```

Watch CI: `gh pr checks --watch`
Expected: all three `Build windows|macos|linux` jobs pass. If any fail, fix on the branch before proceeding (this is the packaging-verification gate).

- [ ] **Step 3: Merge to main**

After CI is green and review passes:

```bash
gh pr merge --squash --delete-branch
```

- [ ] **Step 4: Tag and push the release (PAUSE for user go-ahead)**

Confirm with the user, then:

```bash
git checkout main && git pull
git tag v0.4.0
git push origin v0.4.0
```

- [ ] **Step 5: Verify the release has all platforms' assets**

Watch the tag build: `gh run watch` (or `gh run list --workflow=build.yml`).
Then:

```bash
gh release view v0.4.0 --json assets --jq '.assets[].name'
```

Expected asset names include: a `.exe` + `latest.yml`; a `.dmg` + `.zip` + `latest-mac.yml`; an `.AppImage` + `.deb` + `latest-linux.yml`. **Do not announce until this passes.**

- [ ] **Step 6: Update the LinkedIn announcement and hand off**

Update the earlier LinkedIn draft to lead with "now on Windows, macOS & Linux" and link the release. Present the final text to the user to post (no auto-posting — announcing is user-driven and there is no LinkedIn tool).

---

## Self-Review

**Spec coverage:**
- Per-OS shell → Task 1. ✅
- `sync/service.js` darwin + contract `macos` scope → Task 2 (spec's §1 second half + the whitelist gap found during planning). ✅
- Icons cross-platform → Task 3. ✅
- electron-builder mac/linux targets → Task 4. ✅
- Three-platform CI + update manifests → Task 5. ✅
- Community scaffolding (templates, CONTRIBUTING, Discussions) → Task 6. ✅
- Docs (README, CLAUDE.md) → Task 7. ✅
- Release + verify + announce → Task 8. ✅
- Tests for shell resolver → Task 1. ✅

**Placeholder scan:** No TBD/TODO; all code and commands are concrete.

**Type consistency:** `resolveDefaultShell(platform, env, settings)` signature identical in Task 1 test, implementation, and `index.js` call site. `osScope`/`os()` return strings consistent between Task 2's contract and service changes. Matrix `files`/`flag`/`name` keys consistent across Task 5.

**Note added during planning:** The spec did not mention `shared/contract.js`'s os whitelist; it throws on `macos`. Task 2 covers it so macOS sync doesn't crash.
