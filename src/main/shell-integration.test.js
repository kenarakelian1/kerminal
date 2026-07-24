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
  expect(zshrc.content).toContain('__KERMINAL_ZDOTDIR_ORIG')   // restore happens in .zshrc
  expect(zshrc.content).toContain('.zshrc')                    // sources the user's real .zshrc
  expect(zshenv.content).toContain('__k_tmp')                  // .zshenv re-points ZDOTDIR back to temp
})

test('zsh with no original ZDOTDIR passes an empty marker', () => {
  const r = buildIntegration('zsh', 'linux', { tmpDir: '/tmp/k', env: {} })
  expect(r.env.__KERMINAL_ZDOTDIR_ORIG).toBe('')
})
