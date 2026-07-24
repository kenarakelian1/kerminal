# Titlebar shows the current working directory

**Status:** Design approved (brainstorming)
**Date:** 2026-07-24

## Goal

The Kerminal titlebar should display the shell's current working directory and
update it live as the user `cd`s around. The `K_` logo and "Kerminal" name stay
visible; the cwd is shown alongside them as the **full absolute path**.

## Mechanism: OSC 7 shell integration

The working directory lives inside the PTY's shell process and changes on every
`cd`. The robust, industry-standard way to surface it (VS Code, Windows
Terminal) is **OSC 7**: the shell emits `ESC ] 7 ; file://HOST/PATH ESC \` on
every prompt, and the terminal listens for it.

Default shells do **not** emit OSC 7 on their own, so Kerminal injects a prompt
hook at spawn time. The injection is:

- **Invisible** — delivered via shell startup args/env, never written into the
  interactive buffer, so nothing is echoed.
- **Non-destructive** — it wraps/appends to the user's existing prompt rather
  than replacing it; a user's custom prompt keeps working.

Because Kerminal owns both the emitter and the parser, and because the parser is
written to be tolerant, a user whose prompt *already* emits OSC 7 also works
with no double-handling issues.

## Components

### 1. `src/main/shell-integration.js` (new, pure)

Mirrors the existing pure/testable pattern of `src/main/shell.js`.

```
shellIntegration(shellPath, platform) -> { args, env }
```

Given the resolved shell path and platform, returns the extra spawn `args` and
`env` entries that install the OSC 7 hook. Returns empty `{ args: [], env: {} }`
for an unrecognized shell (graceful no-op — terminal still works, just no cwd).

Shell detection is by basename (case-insensitive) of `shellPath`:

- **PowerShell** (`powershell.exe`, `pwsh`, `pwsh.exe`):
  spawn args `['-NoExit', '-Command', <hook>]`. The hook captures the current
  `prompt` function (default or user's, already loaded from `$PROFILE`), then
  redefines `global:prompt` to `[Console]::Write` the OSC 7 sequence and then
  invoke the captured original. Path source:
  `$executionContext.SessionState.Path.CurrentLocation.Path`, backslashes
  swapped to forward slashes, emitted as `file://$env:COMPUTERNAME/<path>`.
- **bash** (`bash`, `bash.exe`):
  spawn args `['--rcfile', <tempfile>]`. The temp rcfile sources the user's
  `~/.bashrc` (if present) then appends a `PROMPT_COMMAND` that
  `printf`s the OSC 7 sequence using `$PWD` and `$HOSTNAME`.
- **zsh** (`zsh`):
  set `env.ZDOTDIR` to a temp dir containing a `.zshrc` that sources the user's
  real `.zshrc` (honoring their original `ZDOTDIR`/`$HOME`) then registers a
  `precmd`/`chpwd` hook emitting the sequence for `$PWD`.

**Temp-file lifecycle:** bash/zsh temp files are written under
`os.tmpdir()/kerminal-shellint/` at spawn. They are small, idempotent, and safe
to leave; they are (re)written on each spawn. (No per-process cleanup needed —
same posture as the existing `kerminal-images` temp dir.)

### 2. `src/main/index.js` — wire into `spawnPty()`

Compute `const integ = shellIntegration(shellPath, process.platform)` and merge
`integ.args` into the `pty.spawn(shellPath, integ.args, …)` call and
`integ.env` into the existing `env` object. No other spawn behavior changes.

### 3. `src/renderer/terminal.js` — OSC 7 handler + cwd decode

Register `term.parser.registerOscHandler(7, payload => { … ; return true })`.
A pure helper `parseOsc7Cwd(payload, platform)` (exported for tests):

1. Strip a leading `file://<host>` prefix, keeping the path portion.
2. `decodeURIComponent` the path (tolerant of already-raw payloads).
3. On `win32`, turn a leading `/C:/…` into `C:\…` (drop leading slash, swap
   `/`→`\`); on posix leave as-is.
4. Return the cleaned absolute path (or `null` if unparseable).

On a successful parse, update the titlebar cwd element and set `document.title`
to the path (nice for taskbar hover). A tiny renderer helper owns the DOM write
so `terminal.js` stays focused.

### 4. Titlebar UI — `src/renderer/index.html` + `styles.css`

Add a `.title-cwd` element to `#titlebar`, centered via absolute positioning so
it stays centered regardless of the left/right cluster widths. Full absolute
path, constrained `max-width`, `overflow: hidden` + `text-overflow: ellipsis`,
and a `title=` attribute carrying the untruncated path. Empty until the first
prompt fires (near-instant). Part of the draggable region; must not intercept
clicks meant for the buttons (buttons already carry `-webkit-app-region:
no-drag`).

## Data flow

```
cd in shell
  -> prompt hook fires (PowerShell/bash/zsh)
  -> shell writes  ESC]7;file://HOST/PATH ESC\  to the PTY
  -> main forwards PTY data over 'pty:data' IPC  (unchanged)
  -> xterm parses the stream; OSC 7 handler fires with PATH payload
  -> parseOsc7Cwd() -> clean absolute path
  -> titlebar .title-cwd + document.title updated
```

No new IPC channels; the cwd rides the existing PTY data stream.

## Error handling / edge cases

- **Unknown shell:** `shellIntegration` returns a no-op; terminal works, cwd
  simply stays blank. No crash.
- **User prompt customization:** preserved — hooks wrap/append, never replace.
- **Long paths:** ellipsized with full path in the tooltip.
- **Malformed OSC 7 payload:** `parseOsc7Cwd` returns `null`; titlebar keeps its
  previous value.
- **Paths with spaces / percent-encoding:** handled by `decodeURIComponent`;
  raw (unencoded) payloads pass through unchanged.

## Testing (Vitest)

- `shell-integration.test.js`: for each of PowerShell/bash/zsh, assert the
  returned `args`/`env` contain the expected hook markers and the OSC 7 escape;
  assert unknown shells return the empty no-op.
- `parse-osc7-cwd.test.js`: Windows drive paths (`/C:/Users/Ken` →
  `C:\Users\Ken`), posix paths, spaces / `%20`, `file://host` prefix stripping,
  and malformed input → `null`.

## Out of scope

- Per-tab / split cwd (Kerminal is single-terminal today).
- OSC 133 command markers / full shell integration beyond cwd.
- Cleaning up temp integration files on exit.
