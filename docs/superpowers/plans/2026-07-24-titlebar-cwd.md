# Titlebar CWD Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the shell's current working directory (full absolute path) in the Kerminal titlebar, updating live on every `cd`, via OSC 7 shell integration.

**Architecture:** At PTY spawn, inject an invisible per-shell prompt hook (PowerShell/bash/zsh) that emits `ESC]7;file://HOST/PATH ESC\` on every prompt. The renderer registers an xterm OSC 7 handler that decodes the path with a pure `parseOsc7Cwd` helper and writes it into a centered `.title-cwd` element (and `document.title`). The cwd rides the existing PTY data stream — no new IPC.

**Tech Stack:** Electron, node-pty, @xterm/xterm, Vitest.

## Global Constraints

- The injection must be **invisible** (delivered via shell args/env, never written into the interactive buffer) and **non-destructive** (wraps/appends to the user's prompt, never replaces it).
- Keep the existing `K_` logo + "Kerminal" branding; the cwd is shown *alongside* them.
- Display the **full absolute path**.
- Pure/testable logic lives in its own module (mirror `src/main/shell.js` + `src/main/shell.test.js` and `src/renderer/term-options.js` + `.test.js`); Electron/xterm wiring is build-verified, not unit-tested.
- Node ESM, 2-space indent, no semicolons where the surrounding file omits them (renderer files omit trailing semicolons; match each file's local style).
- Run a single test file with: `npx vitest run <path>`. Run all: `npm test`. Build check: `npm run build`.

---

### Task 1: Pure `buildIntegration` module (main)

Produces the spawn `args`, extra `env`, and temp integration `files` for a given shell. Pure — writes nothing to disk; the caller (Task 2) performs the IO. This is the core, fully-testable piece.

**Files:**
- Create: `src/main/shell-integration.js`
- Test: `src/main/shell-integration.test.js`

**Interfaces:**
- Consumes: nothing (standalone pure function).
- Produces:
  ```
  buildIntegration(shellPath: string, platform: string, opts: { tmpDir: string, env: object })
    -> { args: string[], env: object, files: Array<{ path: string, content: string }> }
  ```
  Shell detected by case-insensitive basename of `shellPath`. Unknown shell returns `{ args: [], env: {}, files: [] }`.

- [ ] **Step 1: Write the failing test**

```js
// src/main/shell-integration.test.js
import { test, expect } from 'vitest'
import { buildIntegration } from './shell-integration.js'

const OSC7 = ']7;file://'   // the marker every hook must emit

test('unknown shell is a no-op', () => {
  const r = buildIntegration('/usr/bin/fish', 'linux', { tmpDir: '/tmp/k', env: {} })
  expect(r).toEqual({ args: [], env: {}, files: [] })
})

test('powershell: encoded -NoExit command that wraps the prompt', () => {
  const r = buildIntegration('powershell.exe', 'win32', { tmpDir: 'C:\\tmp\\k', env: {} })
  expect(r.args[0]).toBe('-NoExit')
  expect(r.args[1]).toBe('-EncodedCommand')
  const script = Buffer.from(r.args[2], 'base64').toString('utf16le')
  expect(script).toContain(OSC7)
  expect(script).toContain('function global:prompt')
  expect(script).toContain('$function:prompt')   // captures + calls the original
  expect(r.files).toEqual([])
})

test('pwsh (cross-platform PowerShell) is detected too', () => {
  const r = buildIntegration('/usr/bin/pwsh', 'linux', { tmpDir: '/tmp/k', env: {} })
  expect(r.args[1]).toBe('-EncodedCommand')
})

test('bash: --rcfile temp file sources ~/.bashrc then adds PROMPT_COMMAND', () => {
  const r = buildIntegration('/bin/bash', 'linux', { tmpDir: '/tmp/k', env: {} })
  expect(r.args[0]).toBe('--rcfile')
  const rc = r.files.find(f => f.path === r.args[1])
  expect(rc).toBeTruthy()
  expect(rc.content).toContain('.bashrc')
  expect(rc.content).toContain(OSC7)
  expect(rc.content).toContain('PROMPT_COMMAND')
})

test('zsh: ZDOTDIR temp dir preserves the original ZDOTDIR and hooks precmd', () => {
  const r = buildIntegration('/bin/zsh', 'darwin', { tmpDir: '/tmp/k', env: { ZDOTDIR: '/home/me/cfg' } })
  expect(r.env.ZDOTDIR).toBe('/tmp/k/kerminal-zsh')
  expect(r.env.__KERMINAL_ZDOTDIR_ORIG).toBe('/home/me/cfg')
  const zshrc = r.files.find(f => f.path.endsWith('.zshrc'))
  const zshenv = r.files.find(f => f.path.endsWith('.zshenv'))
  expect(zshrc.content).toContain(OSC7)
  expect(zshrc.content).toContain('precmd')
  expect(zshenv.content).toContain('__KERMINAL_ZDOTDIR_ORIG')
})

test('zsh with no original ZDOTDIR passes an empty marker', () => {
  const r = buildIntegration('zsh', 'linux', { tmpDir: '/tmp/k', env: {} })
  expect(r.env.__KERMINAL_ZDOTDIR_ORIG).toBe('')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/main/shell-integration.test.js`
Expected: FAIL — "Failed to resolve import './shell-integration.js'" / `buildIntegration is not a function`.

- [ ] **Step 3: Write the implementation**

```js
// src/main/shell-integration.js
// Pure builder for OSC 7 shell integration. Given a shell + platform, returns
// the extra spawn args/env and any temp files to write so the shell emits its
// working directory as OSC 7 (ESC]7;file://HOST/PATH ESC\) on every prompt.
// The hooks are invisible (delivered via args/env) and non-destructive (they
// wrap/append to the user's existing prompt). The caller writes `files` to disk.

// basename, lowercased, extension-stripped (".exe") — platform-agnostic.
function shellName(shellPath) {
  const base = String(shellPath).split(/[\\/]/).pop() || ''
  return base.toLowerCase().replace(/\.exe$/, '')
}

// PowerShell: capture the current `prompt` (default or user's, already loaded
// from $PROFILE) and redefine it to emit OSC 7 before calling the original.
// Delivered base64 (UTF-16LE) via -EncodedCommand to sidestep all quoting.
function powershell() {
  const script = [
    '$e=[char]27',
    '$__korig=$function:prompt',
    'function global:prompt {',
    "  $p=$executionContext.SessionState.Path.CurrentLocation.Path.Replace('\\','/')",
    '  $h=[System.Environment]::MachineName',
    '  [Console]::Write("$e]7;file://$h/$p$e\\")',
    '  if ($__korig) { & $__korig } else { "PS $($executionContext.SessionState.Path.CurrentLocation.Path)> " }',
    '}'
  ].join('\n')
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return { args: ['-NoExit', '-EncodedCommand', encoded], env: {}, files: [] }
}

// bash: an --rcfile that sources the user's ~/.bashrc then appends a
// PROMPT_COMMAND emitting OSC 7 (idempotent — won't double-add on re-source).
function bash(tmpDir) {
  const path = `${tmpDir}/kerminal-bashrc`
  const content = [
    '[ -f ~/.bashrc ] && . ~/.bashrc',
    "__kerminal_osc7() { printf '\\033]7;file://%s%s\\033\\\\' \"${HOSTNAME:-localhost}\" \"$PWD\"; }",
    'case "$PROMPT_COMMAND" in',
    '  *__kerminal_osc7*) ;;',
    '  *) PROMPT_COMMAND="__kerminal_osc7${PROMPT_COMMAND:+;$PROMPT_COMMAND}" ;;',
    'esac',
    ''
  ].join('\n')
  return { args: ['--rcfile', path], env: {}, files: [{ path, content }] }
}

// zsh: point ZDOTDIR at a temp dir. Its .zshenv sources the user's real .zshenv
// (restoring ZDOTDIR only for that source) then re-points ZDOTDIR back at our
// temp dir so zsh sources our .zshrc next; that .zshrc restores the real
// ZDOTDIR, sources the user's .zshrc, then hooks precmd to emit OSC 7. The
// original ZDOTDIR is passed through so nothing of the user's config is lost.
function zsh(tmpDir, env) {
  const dir = `${tmpDir}/kerminal-zsh`
  const orig = env.ZDOTDIR || ''
  const zshenv = [
    "# Kerminal zsh integration: source the user's real .zshenv, then keep ZDOTDIR",
    '# pointed at our temp dir so zsh sources our .zshrc (with the OSC 7 hook) next.',
    '__k_tmp="$ZDOTDIR"',
    '__k_orig="${__KERMINAL_ZDOTDIR_ORIG:-$HOME}"',
    'if [ -f "$__k_orig/.zshenv" ]; then',
    '  ZDOTDIR="$__k_orig"',
    '  . "$__k_orig/.zshenv"',
    'fi',
    '[ "$ZDOTDIR" = "$__k_orig" ] && ZDOTDIR="$__k_tmp"',
    ''
  ].join('\n')
  const zshrc = [
    "# Kerminal zsh integration: restore the real ZDOTDIR, source the user's real",
    '# .zshrc, then install the OSC 7 precmd hook.',
    '__k_orig="${__KERMINAL_ZDOTDIR_ORIG:-$HOME}"',
    'ZDOTDIR="$__k_orig"',
    '[ -f "$__k_orig/.zshrc" ] && . "$__k_orig/.zshrc"',
    "__kerminal_osc7() { printf '\\033]7;file://%s%s\\033\\\\' \"${HOST:-localhost}\" \"$PWD\"; }",
    'autoload -Uz add-zsh-hook 2>/dev/null && add-zsh-hook precmd __kerminal_osc7 || precmd_functions+=(__kerminal_osc7)',
    ''
  ].join('\n')
  return {
    args: [],
    env: { ZDOTDIR: dir, __KERMINAL_ZDOTDIR_ORIG: orig },
    files: [
      { path: `${dir}/.zshenv`, content: zshenv },
      { path: `${dir}/.zshrc`, content: zshrc }
    ]
  }
}

export function buildIntegration(shellPath, platform, opts) {
  const { tmpDir, env = {} } = opts || {}
  const name = shellName(shellPath)
  if (name === 'powershell' || name === 'pwsh') return powershell()
  if (name === 'bash') return bash(tmpDir)
  if (name === 'zsh') return zsh(tmpDir, env)
  return { args: [], env: {}, files: [] }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/main/shell-integration.test.js`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add src/main/shell-integration.js src/main/shell-integration.test.js
git commit -m "feat(shell): pure OSC 7 shell-integration builder (PowerShell/bash/zsh)"
```

---

### Task 2: Wire integration into `spawnPty()` (main)

Write the integration temp files and merge its args/env into the `pty.spawn` call. Build-verified (imports Electron; not unit-tested).

**Files:**
- Modify: `src/main/index.js` (imports near top; `spawnPty()` at lines 23-59)

**Interfaces:**
- Consumes: `buildIntegration(shellPath, platform, { tmpDir, env })` from Task 1.
- Produces: no new exports; changes the shell's runtime behavior only.

- [ ] **Step 1: Add imports**

At the top of `src/main/index.js`, extend the `os`/`fs` imports and add the module. The file already imports `tmpdir` from `'os'` and `writeFileSync, mkdirSync, existsSync` from `'fs'`; add `hostname` and `dirname`:

```js
import { tmpdir, hostname } from 'os'
import { join, dirname } from 'path'
import { writeFileSync, mkdirSync, existsSync } from 'fs'
import { buildIntegration } from './shell-integration.js'
```

(Note: `join` is already imported from `'path'` — just add `dirname` to that existing import line rather than duplicating it.)

- [ ] **Step 2: Build + apply the integration inside `spawnPty()`**

Replace the spawn block (`src/main/index.js:28-37`) — currently:

```js
  const shellPath = defaultShell()
  console.log('[kerminal] spawning PTY:', shellPath)
  try {
    ptyProcess = pty.spawn(shellPath, [], {
      name: 'xterm-256color',
      cols: 80,
      rows: 24,
      cwd: app.getPath('home'),
      env: { ...process.env, TERM: 'xterm-256color' }
    })
    console.log('[kerminal] PTY spawned, pid=', ptyProcess.pid)
```

with:

```js
  const shellPath = defaultShell()
  console.log('[kerminal] spawning PTY:', shellPath)

  // OSC 7 shell integration: inject an invisible prompt hook so the shell
  // reports its cwd, which the renderer shows in the titlebar. Best-effort —
  // any failure here must never stop the shell from spawning.
  let integ = { args: [], env: {}, files: [] }
  try {
    const intgDir = join(tmpdir(), 'kerminal-shellint')
    integ = buildIntegration(shellPath, process.platform, { tmpDir: intgDir, env: process.env })
    for (const f of integ.files) {
      mkdirSync(dirname(f.path), { recursive: true })
      writeFileSync(f.path, f.content)
    }
  } catch (err) {
    console.error('[kerminal] shell-integration setup failed (continuing without cwd):', err)
    integ = { args: [], env: {}, files: [] }
  }

  try {
    ptyProcess = pty.spawn(shellPath, integ.args, {
      name: 'xterm-256color',
      cols: 80,
      rows: 24,
      cwd: app.getPath('home'),
      env: { ...process.env, TERM: 'xterm-256color', ...integ.env }
    })
    console.log('[kerminal] PTY spawned, pid=', ptyProcess.pid)
```

Leave the rest of `spawnPty()` (the `catch`, `onData`, `onExit`) unchanged.

- [ ] **Step 3: Build to verify it compiles**

Run: `npm run build`
Expected: builds into `out/` with no errors.

- [ ] **Step 4: Manual smoke check (record result, do not skip)**

Run: `npm start`, then in the terminal `cd` into a couple of directories. Open DevTools (F12) → Console and confirm no errors. (The titlebar element doesn't exist until Task 4/5; here you're only confirming the shell still spawns normally and PowerShell's prompt/banner look unchanged.) Confirm the main-process log shows `[kerminal] PTY spawned, pid=…`.

- [ ] **Step 5: Commit**

```bash
git add src/main/index.js
git commit -m "feat(terminal): install OSC 7 shell integration at PTY spawn"
```

---

### Task 3: Pure `parseOsc7Cwd` decoder (renderer)

Decode an OSC 7 payload into a display path. Self-describing (no platform arg needed): a Windows drive path arrives as `/C:/…` and is converted to `C:\…`; posix paths pass through.

**Files:**
- Create: `src/renderer/osc7.js`
- Test: `src/renderer/osc7.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `parseOsc7Cwd(payload: string) -> string | null`

- [ ] **Step 1: Write the failing test**

```js
// src/renderer/osc7.test.js
import { test, expect } from 'vitest'
import { parseOsc7Cwd } from './osc7.js'

test('windows drive path: strips file://HOST and converts to backslashes', () => {
  expect(parseOsc7Cwd('file://DESKTOP/C:/Users/Ken')).toBe('C:\\Users\\Ken')
})

test('posix path passes through', () => {
  expect(parseOsc7Cwd('file://mbp/home/ken/dev')).toBe('/home/ken/dev')
})

test('empty-host posix form (file:///home/ken)', () => {
  expect(parseOsc7Cwd('file:///home/ken')).toBe('/home/ken')
})

test('percent-encoded spaces are decoded', () => {
  expect(parseOsc7Cwd('file://h/C:/Users/Ken/My%20Docs')).toBe('C:\\Users\\Ken\\My Docs')
})

test('raw (unencoded) space still works', () => {
  expect(parseOsc7Cwd('file://h/home/a b')).toBe('/home/a b')
})

test('malformed / empty input returns null', () => {
  expect(parseOsc7Cwd('')).toBeNull()
  expect(parseOsc7Cwd(undefined)).toBeNull()
  expect(parseOsc7Cwd('file://HOST')).toBeNull()   // no path portion
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/renderer/osc7.test.js`
Expected: FAIL — cannot resolve `./osc7.js`.

- [ ] **Step 3: Write the implementation**

```js
// src/renderer/osc7.js
// Decode an OSC 7 payload (the body after "7;", e.g. "file://HOST/C:/Users/Ken")
// into a display path. Self-describing: a Windows drive path arrives as
// "/C:/..." and is converted to "C:\..."; posix paths pass through unchanged.
// Tolerant of raw (unencoded) payloads and of a prompt that already emits OSC 7.
export function parseOsc7Cwd(payload) {
  if (typeof payload !== 'string' || !payload) return null
  let s = payload
  const scheme = s.match(/^file:\/\/[^/]*/)   // strip "file://" + host, keep leading "/..."
  if (scheme) s = s.slice(scheme[0].length)
  if (!s) return null
  let path
  try { path = decodeURIComponent(s) } catch { path = s }
  if (/^\/[A-Za-z]:/.test(path)) path = path.slice(1).replace(/\//g, '\\')   // "/C:/x" -> "C:\x"
  return path || null
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/renderer/osc7.test.js`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add src/renderer/osc7.js src/renderer/osc7.test.js
git commit -m "feat(renderer): pure OSC 7 cwd path decoder"
```

---

### Task 4: Titlebar cwd element + styles

Add the centered `.title-cwd` element and its CSS. Keeps the `K_`/"Kerminal" branding; the path is centered, ellipsized, click-through, with a full-path tooltip.

**Files:**
- Modify: `src/renderer/index.html` (titlebar `<header>` at lines 12-25)
- Modify: `src/renderer/styles.css` (titlebar section around lines 34-59)

**Interfaces:**
- Consumes: nothing.
- Produces: DOM element `#title-cwd` (consumed by Task 5).

- [ ] **Step 1: Add the element to the titlebar**

In `src/renderer/index.html`, inside `<header id="titlebar">`, add the cwd span between the `.title-left` div (ends line 16) and the `.title-actions` div (starts line 17):

```html
    <div class="title-left">
      <span class="logo">K<span class="logo-cursor">_</span></span>
      <span class="title-text">Kerminal</span>
    </div>
    <span id="title-cwd" class="title-cwd"></span>
    <div class="title-actions">
```

- [ ] **Step 2: Add the CSS**

In `src/renderer/styles.css`, make `#titlebar` a positioning context by adding `position: relative;` to its existing rule (the block starting at line 35), then add a new `.title-cwd` rule after the `.title-text` rule (line 57):

```css
.title-cwd {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  max-width: 46%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 12px;
  opacity: 0.55;
  pointer-events: none;   /* never intercept titlebar drag or the window buttons */
}
```

Add `position: relative;` to the `#titlebar` rule at line 35 (alongside `height`, `flex`, `display`, etc.).

- [ ] **Step 3: Build to verify it compiles**

Run: `npm run build`
Expected: builds with no errors.

- [ ] **Step 4: Commit**

```bash
git add src/renderer/index.html src/renderer/styles.css
git commit -m "feat(ui): add centered cwd element to the titlebar"
```

---

### Task 5: Register the OSC 7 handler in `terminal.js`

Wire the xterm OSC 7 handler to decode the payload and update the titlebar + `document.title`. Build-verified + manual (xterm runtime).

**Files:**
- Modify: `src/renderer/terminal.js` (add import at top; register handler in `createTerminal`, after `term.open(host)` at line 41 and before the PTY wiring at line 52)

**Interfaces:**
- Consumes: `parseOsc7Cwd(payload)` from Task 3; the `#title-cwd` element from Task 4.
- Produces: no new exports.

- [ ] **Step 1: Add the import**

At the top of `src/renderer/terminal.js`, after the `termOptions` import (line 8):

```js
import { parseOsc7Cwd } from './osc7.js'
```

- [ ] **Step 2: Register the OSC 7 handler**

In `createTerminal`, after `term.open(host)` (line 41), add:

```js
  // OSC 7 (ESC]7;file://HOST/PATH ESC\) — the shell reports its cwd on every
  // prompt (installed by main/shell-integration.js). Show it in the titlebar.
  const cwdEl = document.getElementById('title-cwd')
  term.parser.registerOscHandler(7, (payload) => {
    const cwd = parseOsc7Cwd(payload)
    if (cwd) {
      if (cwdEl) { cwdEl.textContent = cwd; cwdEl.title = cwd }
      document.title = `${cwd} — Kerminal`
    }
    return true   // handled
  })
```

- [ ] **Step 3: Build to verify it compiles**

Run: `npm run build`
Expected: builds with no errors.

- [ ] **Step 4: Manual verification (record the result — this is the acceptance test)**

Run: `npm start`. Then:
1. Confirm the titlebar shows the home directory path shortly after launch (PowerShell prints its first prompt near-instantly).
2. `cd` into a few directories (including one with a space in the name) and confirm the titlebar path updates each time and matches the shell's actual location.
3. Confirm the `K_` logo + "Kerminal" text are still visible and the window buttons (min/max/close, settings, sync, guide) still click — the centered path must not block them.
4. Hover the taskbar entry and confirm the window title includes the path.
5. F12 → Console: no errors.

- [ ] **Step 5: Run the full test suite**

Run: `npm test`
Expected: all tests pass (existing suite + the new `shell-integration` and `osc7` tests).

- [ ] **Step 6: Commit**

```bash
git add src/renderer/terminal.js
git commit -m "feat(terminal): show cwd in titlebar via OSC 7 handler"
```

---

## Notes / known limitations (v1)

- **Windows cwd sequence:** ConPTY forwards OSC 7 to the terminal; this is the same standard sequence VS Code uses. If a future Windows build is found to strip it, OSC 9;9 is the ConPTY-native fallback (out of scope here).
- **zsh `.zshenv` in the real ZDOTDIR:** restored inside our temp `.zshenv` before sourcing the user's — covered. Exotic multi-file zsh setups (`.zprofile`/`.zlogin`) are unaffected because ZDOTDIR is restored before they run.
- **Temp files** live under `os.tmpdir()/kerminal-shellint/`, are rewritten each spawn, and are not cleaned up on exit (same posture as the existing `kerminal-images` temp dir).
- **cwd is blank until the first prompt** fires (near-instant); intentional, no placeholder text.

## Self-review

- **Spec coverage:** OSC 7 mechanism (Tasks 1-2-5); `shell-integration.js` per-shell hooks incl. PowerShell/bash/zsh (Task 1); wire into `spawnPty` (Task 2); renderer OSC 7 handler + `parseOsc7Cwd` (Tasks 3, 5); titlebar element/CSS with branding + full path + ellipsis + tooltip (Task 4); `document.title` (Task 5); tests for hooks and decoder (Tasks 1, 3); error/edge handling — unknown shell no-op (Task 1), best-effort spawn (Task 2), malformed payload → null (Task 3). All spec sections map to a task.
- **Refinement vs spec:** `parseOsc7Cwd` is single-arg (self-describing from the payload) rather than the `(payload, platform)` sketched in the spec — avoids threading platform into the renderer. Behavior is identical.
- **Type consistency:** `buildIntegration(shellPath, platform, {tmpDir, env}) -> {args, env, files}` and `parseOsc7Cwd(payload) -> string|null` are used identically everywhere referenced (Tasks 2 and 5 consume exactly these).
- **Placeholder scan:** none — every code step shows complete content.
