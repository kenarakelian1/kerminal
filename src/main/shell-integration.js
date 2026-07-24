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
