// Resolve the shell to spawn for the PTY, per platform.
// A user-configured `settings.shell` always wins; otherwise pick a sane
// per-OS default, honoring $SHELL on unix.
export function resolveDefaultShell(platform, env, settings) {
  if (settings && settings.shell) return settings.shell
  if (platform === 'win32') return 'powershell.exe'
  if (platform === 'darwin') return (env && env.SHELL) || '/bin/zsh'
  return (env && env.SHELL) || '/bin/bash'
}
